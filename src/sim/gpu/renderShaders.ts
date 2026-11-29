import { PARTICLE_SPACING } from "../params";
import { COMMON } from "./shaders";

const f = (value: number): string => value.toPrecision(9);

export const BACKGROUND = { r: 0.04, g: 0.06, b: 0.1, a: 1 };

export const DENSITY_DOWNSCALE = 2;
const KERNEL_SPACINGS = 2;
/** Field value deep inside a body, from the kernel's integral over the particle density. */
const INTERIOR = (Math.PI * KERNEL_SPACINGS ** 2) / 3;

/** Pass 1: kernels add up into a density field. r/g fluid/solid density, b/a the same weighted by speed. */
export const DENSITY_SHADER = /* wgsl */ `
${COMMON}

@group(0) @binding(0) var<storage, read> particles: array<Particle>;
@group(0) @binding(1) var<uniform> params: Params;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
  @location(1) speed: f32,
  @location(2) @interpolate(flat) solid: f32,
}

const SPEED_FOR_WHITE: f32 = 1.5;
const RADIUS: f32 = ${f(PARTICLE_SPACING * KERNEL_SPACINGS)};

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Vertex {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  );
  let corner = corners[vi];
  let p = particles[ii];
  let size = domainSize();
  let centre = p.x / size * 2.0 - 1.0;
  var out: Vertex;
  out.position = vec4f(centre + corner * RADIUS * 2.0 / size, 0.0, 1.0);
  out.corner = corner;
  out.speed = length(p.v);
  out.solid = select(0.0, 1.0, isSolid(p));
  return out;
}

@fragment
fn fragmentMain(in: Vertex) -> @location(0) vec4f {
  let r2 = dot(in.corner, in.corner);
  if (r2 > 1.0) { discard; }
  let falloff = (1.0 - r2) * (1.0 - r2);
  let weighted = falloff * clamp(in.speed / SPEED_FOR_WHITE, 0.0, 1.0);
  if (in.solid > 0.5) { return vec4f(0.0, falloff, 0.0, weighted); }
  return vec4f(falloff, 0.0, weighted, 0.0);
}
`;

export const COMPOSITE_SHADER = /* wgsl */ `
@group(0) @binding(0) var density: texture_2d<f32>;
@group(0) @binding(1) var smoothly: sampler;

const INTERIOR: f32 = ${f(INTERIOR)};
const THRESHOLD: f32 = ${f(INTERIOR * 0.2)};
const EDGE: f32 = ${f(INTERIOR * 0.06)};
const FILL_STRENGTH: f32 = 0.9;
const FOAM_STRENGTH: f32 = 0.9;
const FOAM: vec3f = vec3f(0.93, 0.98, 1.0);
const FILL_REACH: f32 = ${f(PARTICLE_SPACING * 3)};
const BACKGROUND: vec3f = vec3f(${f(BACKGROUND.r)}, ${f(BACKGROUND.g)}, ${f(BACKGROUND.b)});

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// Where the pool is: the solid counts up to fourfold, so the pool closes the gap the solver keeps open around a
// solid, but only where there is fluid, so a dry solid gets no water-coloured rim.
fn poolField(c: vec4f) -> f32 {
  return c.r + min(4.0 * c.g, 16.0 * c.r);
}

fn poolAt(uv: vec2f) -> f32 {
  return poolField(textureSampleLevel(density, smoothly, uv, 0.0));
}

// x: the pool with small voids closed, since the solver leaves them in moving water: a pixel with water on both
// sides, left and right or above and below, counts as water. y: the density averaged over that neighbourhood.
fn poolShape(uv: vec2f, centre: f32) -> vec2f {
  let dims = vec2f(textureDimensions(density));
  let reach = vec2f(FILL_REACH * dims.y / dims.x, FILL_REACH);
  let ring = vec4f(
    poolAt(uv - vec2f(reach.x, 0.0)), poolAt(uv + vec2f(reach.x, 0.0)),
    poolAt(uv - vec2f(0.0, reach.y)), poolAt(uv + vec2f(0.0, reach.y)),
  );
  let between = max(min(ring.x, ring.y), min(ring.z, ring.w));
  let filled = max(centre, FILL_STRENGTH * between * smoothstep(0.3 * INTERIOR, 0.5 * INTERIOR, between));
  return vec2f(filled, (centre + ring.x + ring.y + ring.z + ring.w) / 5.0);
}

fn body(field: f32, base: vec3f) -> vec4f {
  return vec4f(base, smoothstep(THRESHOLD - EDGE, THRESHOLD + EDGE, field));
}

@fragment
fn fragmentMain(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let uv = position.xy / (${f(DENSITY_DOWNSCALE)} * vec2f(textureDimensions(density)));
  let c = textureSampleLevel(density, smoothly, uv, 0.0);

  let poolSpeed = (c.b + c.a) / max(c.r + c.g, 1e-4);
  let pool = poolShape(uv, poolField(c));
  let foam = 1.0 - smoothstep(0.5 * INTERIOR, INTERIOR, pool.y);
  let water = mix(vec3f(0.06, 0.5, 0.82), vec3f(0.9, 0.99, 1.0), poolSpeed);
  let fluid = body(pool.x, mix(water, FOAM, FOAM_STRENGTH * foam));
  let solidSpeed = c.a / max(c.g, 1e-4);
  let solid = body(c.g, mix(vec3f(0.95, 0.5, 0.1), vec3f(1.0, 0.9, 0.55), solidSpeed));

  var colour = mix(BACKGROUND, fluid.rgb, fluid.a);
  colour = mix(colour, solid.rgb, solid.a);
  return vec4f(colour, 1.0);
}
`;
