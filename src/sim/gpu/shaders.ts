import {
  BIN_CAPACITY,
  BIN_REACH,
  CELL_SIZE,
  FIXED_POINT_SCALE,
  GRID_ROWS,
  MATERIAL_SOLID,
  PAINT_CLEARANCE,
  PARTICLE_SPACING,
  PARTICLES_PER_CELL,
  SHIFT_REACH_SPACINGS,
  SURFACE_REACH_SPACINGS,
  WALL_CELLS,
} from "../params";

/** A float literal WGSL always parses as `f32`, never as an integer. */
const f = (value: number): string => value.toPrecision(9);

export const COMMON = /* wgsl */ `
struct Params {
  gravity: vec2f,
  pointer: vec2f,
  stiffness: f32,
  dt: f32,
  count: u32,
  pointerRadius: f32,
  pointerAccel: f32,
  solidStiffness: f32,
  gridColumns: u32,
  // Candidates or erase segments in this submission.
  batchCount: u32,
}

struct Particle {
  x: vec2f,
  v: vec2f,
  c: mat2x2f,
  j: f32,
  material: f32,
  f: mat2x2f,
}

const ROWS: u32 = ${String(GRID_ROWS)}u;
const GRID_F: f32 = ${f(GRID_ROWS)};
const DX: f32 = ${f(CELL_SIZE)};
const INV_DX: f32 = ${f(GRID_ROWS)};
const FIXED: f32 = ${f(FIXED_POINT_SCALE)};
const SOLID: f32 = ${f(MATERIAL_SOLID)};
const WALL: u32 = ${String(WALL_CELLS)}u;

fn domainSize() -> vec2f {
  return vec2f(f32(params.gridColumns), GRID_F) * DX;
}

fn isSolid(p: Particle) -> bool {
  return p.material > 0.5 * SOLID;
}
`;

export const COMPUTE_SHADER = /* wgsl */ `
${COMMON}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
// Per cell: mass, momentum x, momentum y, as fixed-point i32 so atomicAdd can sum them.
@group(0) @binding(2) var<storage, read_write> grid: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read_write> gridVelocity: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> binCounts: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> binItems: array<u32>;
@group(0) @binding(6) var<storage, read_write> shifts: array<vec2f>;
// Per candidate: x, y, material, unused. An erase segment takes two: its ends, then the radius.
@group(0) @binding(7) var<storage, read> candidates: array<vec4f>;
@group(0) @binding(8) var<storage, read_write> resultCount: u32;

// A window resize can narrow the domain under particles; keep the 3x3 stencil inside the grid.
fn insideDomain(x: vec2f) -> vec2f {
  return clamp(x, vec2f(2.0 * DX), domainSize() - 2.0 * DX);
}

const MIN_DET: f32 = 0.1;
// Chosen empirically, no fixed source: without a floor on the pressure, fluid packed against a wall blows up.
const MIN_J: f32 = 0.6;

fn rotationOf(f: mat2x2f) -> mat2x2f {
  let cosine = f[0][0] + f[1][1];
  let sine = f[0][1] - f[1][0];
  let norm = length(vec2f(cosine, sine));
  if (norm < 1e-6) { return mat2x2f(1.0, 0.0, 0.0, 1.0); }
  return mat2x2f(cosine / norm, sine / norm, -sine / norm, cosine / norm);
}

// Fixed corotated elasticity, Kirchhoff stress P F^T, with equal Lame parameters.
fn solidStress(f: mat2x2f) -> mat2x2f {
  let j = determinant(f);
  let volumetric = params.solidStiffness * (j - 1.0) * j;
  return 2.0 * params.solidStiffness * (f - rotationOf(f)) * transpose(f)
    + mat2x2f(volumetric, 0.0, 0.0, volumetric);
}

fn keepInvertible(f: mat2x2f) -> mat2x2f {
  if (determinant(f) >= MIN_DET) { return f; }
  return sqrt(MIN_DET) * rotationOf(f);
}

// Quadratic B-spline weights of the three grid nodes a particle touches, per axis.
fn weights(fx: vec2f) -> array<vec2f, 3> {
  return array<vec2f, 3>(
    0.5 * (1.5 - fx) * (1.5 - fx),
    0.75 - (fx - 1.0) * (fx - 1.0),
    0.5 * (fx - 0.5) * (fx - 0.5),
  );
}

@compute @workgroup_size(64)
fn clearGrid(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.gridColumns * ROWS) { return; }
  atomicStore(&grid[3u * id.x], 0);
  atomicStore(&grid[3u * id.x + 1u], 0);
  atomicStore(&grid[3u * id.x + 2u], 0);
}

// Particle to grid: scatter mass and affine momentum (MLS-MPM), unit particle mass.
@compute @workgroup_size(64)
fn particleToGrid(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  let p = particles[id.x];
  let xg = insideDomain(p.x) * GRID_F;
  let base = vec2i(floor(xg - 0.5));
  let fx = xg - vec2f(base);
  var w = weights(fx);

  var kirchhoff = mat2x2f(0.0, 0.0, 0.0, 0.0);
  if (isSolid(p)) {
    kirchhoff = solidStress(p.f);
  } else {
    let pressure = params.stiffness * (max(p.j, MIN_J) - 1.0);
    kirchhoff = mat2x2f(pressure, 0.0, 0.0, pressure);
  }
  let affine = (-params.dt * 4.0 * INV_DX * INV_DX) * kirchhoff + p.c;

  for (var a = 0; a < 3; a++) {
    for (var b = 0; b < 3; b++) {
      let dpos = (vec2f(f32(a), f32(b)) - fx) * DX;
      let weight = w[a].x * w[b].y;
      let momentum = weight * (p.v + affine * dpos);
      let cell = vec2u(base + vec2i(a, b));
      let index = 3u * (cell.y * params.gridColumns + cell.x);
      atomicAdd(&grid[index], i32(round(weight * FIXED)));
      atomicAdd(&grid[index + 1u], i32(round(momentum.x * FIXED)));
      atomicAdd(&grid[index + 2u], i32(round(momentum.y * FIXED)));
    }
  }
}

// Grid update: momentum to velocity, then gravity, the pointer and the walls.
@compute @workgroup_size(64)
fn updateGrid(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.gridColumns * ROWS) { return; }
  let mass = f32(atomicLoad(&grid[3u * i])) / FIXED;
  var v = vec2f(0.0);
  if (mass > 0.0) {
    v = vec2f(f32(atomicLoad(&grid[3u * i + 1u])), f32(atomicLoad(&grid[3u * i + 2u]))) / (FIXED * mass);
    v += params.dt * params.gravity;

    let node = vec2f(f32(i % params.gridColumns), f32(i / params.gridColumns));
    let toPointer = params.pointer - node * DX;
    let distance = length(toPointer);
    if (distance < params.pointerRadius && distance > 1e-5) {
      v += params.dt * params.pointerAccel * (toPointer / distance) * (1.0 - distance / params.pointerRadius);
    }

    let x = i % params.gridColumns;
    let y = i / params.gridColumns;
    if ((x < WALL && v.x < 0.0) || (x > params.gridColumns - WALL && v.x > 0.0)) { v.x = 0.0; }
    if ((y < WALL && v.y < 0.0) || (y > ROWS - WALL && v.y > 0.0)) { v.y = 0.0; }
  }
  gridVelocity[i] = v;
}

// Grid to particle: gather velocity and the affine matrix, then advect.
@compute @workgroup_size(64)
fn gridToParticle(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  var p = particles[id.x];
  p.x = insideDomain(p.x);
  let xg = p.x * GRID_F;
  let base = vec2i(floor(xg - 0.5));
  let fx = xg - vec2f(base);
  var w = weights(fx);

  var velocity = vec2f(0.0);
  var c = mat2x2f(0.0, 0.0, 0.0, 0.0);
  for (var a = 0; a < 3; a++) {
    for (var b = 0; b < 3; b++) {
      let dpos = vec2f(f32(a), f32(b)) - fx;
      let cell = vec2u(base + vec2i(a, b));
      let gv = gridVelocity[cell.y * params.gridColumns + cell.x];
      let weight = w[a].x * w[b].y;
      velocity += weight * gv;
      c += (4.0 * INV_DX * weight) * mat2x2f(gv * dpos.x, gv * dpos.y);
    }
  }

  p.v = velocity;
  p.c = c;
  p.x = insideDomain(p.x + params.dt * velocity);
  if (isSolid(p)) {
    p.f = keepInvertible((mat2x2f(1.0, 0.0, 0.0, 1.0) + params.dt * c) * p.f);
  } else {
    p.j = max(p.j * (1.0 + params.dt * (c[0][0] + c[1][1])), MIN_DET);
  }
  particles[id.x] = p;
}

const BIN_CAPACITY: u32 = ${String(BIN_CAPACITY)}u;
const SHIFT_REACH: f32 = ${f(SHIFT_REACH_SPACINGS * PARTICLE_SPACING)};
const SURFACE_REACH: f32 = ${f(SURFACE_REACH_SPACINGS * PARTICLE_SPACING)};
const BIN_REACH: i32 = ${String(BIN_REACH)};
// Chosen empirically, no fixed source.
const SHIFT_STRENGTH: f32 = 1.0;
const SHIFT_CAP: f32 = ${f(PARTICLE_SPACING)};
const SURFACE_LEAN_START: f32 = 0.15;
const SURFACE_LEAN_FULL: f32 = 0.3;

fn binOf(x: vec2f) -> u32 {
  let cell = vec2u(floor(x * INV_DX));
  return cell.y * params.gridColumns + cell.x;
}

@compute @workgroup_size(64)
fn clearBins(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.gridColumns * ROWS) { return; }
  atomicStore(&binCounts[id.x], 0u);
}

@compute @workgroup_size(64)
fn fillBins(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  let p = particles[id.x];
  if (isSolid(p)) { return; }
  let bin = binOf(insideDomain(p.x));
  let slot = atomicAdd(&binCounts[bin], 1u);
  if (slot < BIN_CAPACITY) { binItems[bin * BIN_CAPACITY + slot] = id.x; }
}

@compute @workgroup_size(64)
fn chooseShift(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  let p = particles[id.x];
  shifts[id.x] = vec2f(0.0);
  if (isSolid(p)) { return; }

  let bin = vec2i(floor(insideDomain(p.x) * INV_DX));
  var push = vec2f(0.0);
  var toward = vec2f(0.0);
  var pushWeight = 0.0;
  var surfaceWeight = 0.0;
  for (var a = -BIN_REACH; a <= BIN_REACH; a++) {
    for (var b = -BIN_REACH; b <= BIN_REACH; b++) {
      let cell = bin + vec2i(a, b);
      if (cell.x < 0 || cell.y < 0 || cell.x >= i32(params.gridColumns) || cell.y >= i32(ROWS)) { continue; }
      let neighbour = u32(cell.y) * params.gridColumns + u32(cell.x);
      let n = min(atomicLoad(&binCounts[neighbour]), BIN_CAPACITY);
      for (var k = 0u; k < n; k++) {
        let j = binItems[neighbour * BIN_CAPACITY + k];
        if (j == id.x) { continue; }
        let offset = particles[j].x - p.x;
        let d = length(offset);
        if (d >= SURFACE_REACH || d < 1e-7) { continue; }
        let closeness = 1.0 - d / SURFACE_REACH;
        toward += closeness * closeness * offset;
        surfaceWeight += closeness * closeness;
        if (d < SHIFT_REACH) {
          let w = (1.0 - d / SHIFT_REACH) * (1.0 - d / SHIFT_REACH);
          push -= w * offset / d;
          pushWeight += w;
        }
      }
    }
  }
  if (pushWeight <= 0.0) { return; }

  var shift = SHIFT_STRENGTH * SHIFT_REACH * push;
  let lean = length(toward) / (surfaceWeight * SURFACE_REACH);
  let surface = smoothstep(SURFACE_LEAN_START, SURFACE_LEAN_FULL, lean);
  if (lean > 1e-6) {
    let normal = -toward / length(toward);
    shift -= surface * dot(shift, normal) * normal;
  }
  let size = length(shift);
  if (size > SHIFT_CAP) { shift *= SHIFT_CAP / size; }
  shifts[id.x] = shift;
}

@compute @workgroup_size(64)
fn applyShift(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  particles[id.x].x = insideDomain(particles[id.x].x + shifts[id.x]);
}

// Painting bins every particle, solids too, unlike fillBins; the shifting bins are rebuilt next step.
@compute @workgroup_size(64)
fn fillOccupancy(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  let bin = binOf(insideDomain(particles[id.x].x));
  let slot = atomicAdd(&binCounts[bin], 1u);
  if (slot < BIN_CAPACITY) { binItems[bin * BIN_CAPACITY + slot] = id.x; }
}

const PARTICLES_PER_CELL: u32 = ${String(PARTICLES_PER_CELL)}u;
const PAINT_CLEARANCE: f32 = ${f(PAINT_CLEARANCE)};

fn isFree(x: vec2f) -> bool {
  if (atomicLoad(&binCounts[binOf(x)]) >= PARTICLES_PER_CELL) { return false; }
  let bin = vec2i(floor(x * INV_DX));
  for (var a = -1; a <= 1; a++) {
    for (var b = -1; b <= 1; b++) {
      let cell = bin + vec2i(a, b);
      if (cell.x < 0 || cell.y < 0 || cell.x >= i32(params.gridColumns) || cell.y >= i32(ROWS)) { continue; }
      let neighbour = u32(cell.y) * params.gridColumns + u32(cell.x);
      let n = min(atomicLoad(&binCounts[neighbour]), BIN_CAPACITY);
      for (var k = 0u; k < n; k++) {
        if (distance(particles[binItems[neighbour * BIN_CAPACITY + k]].x, x) < PAINT_CLEARANCE) { return false; }
      }
    }
  }
  return true;
}

// One invocation, so each accepted particle is binned before the next candidate is tested.
@compute @workgroup_size(1)
fn appendPainted() {
  var count = params.count;
  for (var i = 0u; i < params.batchCount; i++) {
    if (count >= arrayLength(&particles)) { break; }
    let candidate = candidates[i];
    let x = candidate.xy;
    if (any(x != insideDomain(x)) || !isFree(x)) { continue; }
    particles[count] = Particle(x, vec2f(0.0), mat2x2f(0.0, 0.0, 0.0, 0.0), 1.0, candidate.z, mat2x2f(1.0, 0.0, 0.0, 1.0));
    let bin = binOf(x);
    let slot = atomicLoad(&binCounts[bin]);
    binItems[bin * BIN_CAPACITY + slot] = count;
    atomicStore(&binCounts[bin], slot + 1u);
    count++;
  }
  resultCount = count;
}

// The erased flag goes in shifts, which the next step overwrites.
@compute @workgroup_size(64)
fn markErased(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.count) { return; }
  let x = particles[id.x].x;
  var erased = 0.0;
  for (var i = 0u; i < params.batchCount; i++) {
    let ends = candidates[2u * i];
    let a = ends.xy;
    let ab = ends.zw - a;
    let length2 = dot(ab, ab);
    var along = 0.0;
    if (length2 > 0.0) { along = clamp(dot(x - a, ab) / length2, 0.0, 1.0); }
    if (distance(x, a + along * ab) <= candidates[2u * i + 1u].x) {
      erased = 1.0;
      break;
    }
  }
  shifts[id.x] = vec2f(erased, 0.0);
}

@compute @workgroup_size(1)
fn compactErased() {
  var kept = 0u;
  for (var i = 0u; i < params.count; i++) {
    if (shifts[i].x != 0.0) { continue; }
    if (kept != i) { particles[kept] = particles[i]; }
    kept++;
  }
  resultCount = kept;
}
`;
