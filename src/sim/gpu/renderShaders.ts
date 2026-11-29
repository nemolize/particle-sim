import { PARTICLE_SPACING } from "../params";
import { COMMON } from "./shaders";

const f = (value: number): string => value.toPrecision(9);

export const BACKGROUND = { r: 0.04, g: 0.06, b: 0.1, a: 1 };

const KERNEL_SPACINGS = 2.5;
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
  let weighted = falloff * clamp(in.speed / 4.0, 0.0, 1.0);
  if (in.solid > 0.5) { return vec4f(0.0, falloff, 0.0, weighted); }
  return vec4f(falloff, 0.0, weighted, 0.0);
}
`;

export const COMPOSITE_SHADER = /* wgsl */ `
@group(0) @binding(0) var density: texture_2d<f32>;

const INTERIOR: f32 = ${f(INTERIOR)};
const THRESHOLD: f32 = ${f(INTERIOR * 0.35)};
const HEIGHT_CAP: f32 = ${f(INTERIOR * 0.7)};
const EDGE: f32 = ${f(INTERIOR * 0.1)};
const KERNEL_RADIUS: f32 = ${f(PARTICLE_SPACING * KERNEL_SPACINGS)};
const BACKGROUND: vec3f = vec3f(${f(BACKGROUND.r)}, ${f(BACKGROUND.g)}, ${f(BACKGROUND.b)});
const LIGHT: vec3f = vec3f(-0.4, 0.55, 0.73);

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// Where the pool is: the solid counts fourfold, so the pool closes the gap the solver keeps open around a solid.
fn poolField(c: vec4f) -> f32 {
  return c.r + 4.0 * c.g;
}

fn at(q: vec2i) -> vec4f {
  let last = vec2i(textureDimensions(density)) - 1;
  return textureLoad(density, clamp(q, vec2i(0), last), 0);
}

// Capped so interior density ripples stay flat; field 0 is the pool (solid included), 1 the solid.
fn height(q: vec2i, field: i32) -> f32 {
  let c = at(q);
  return min(select(poolField(c), c.g, field == 1), HEIGHT_CAP);
}

fn normalOf(p: vec2i, reach: i32, field: i32) -> vec3f {
  let gx = height(p + vec2i(reach, 0), field) - height(p - vec2i(reach, 0), field);
  let gy = height(p - vec2i(0, reach), field) - height(p + vec2i(0, reach), field);
  return normalize(vec3f(-gx, -gy, 0.35 * HEIGHT_CAP));
}

fn shade(base: vec3f, n: vec3f, gloss: f32) -> vec3f {
  let diffuse = 0.55 + 0.45 * dot(n, LIGHT);
  let specular = pow(max(reflect(-LIGHT, n).z, 0.0), 40.0) * gloss;
  let rim = pow(1.0 - n.z, 2.0) * gloss * 0.5;
  return base * diffuse + vec3f(specular) + rim * vec3f(0.6, 0.8, 1.0);
}

@fragment
fn fragmentMain(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let p = vec2i(position.xy);
  let c = at(p);
  let reach = max(1, i32(1.0 * KERNEL_RADIUS * f32(textureDimensions(density).y)));

  var colour = BACKGROUND;

  let fluid = smoothstep(THRESHOLD - EDGE, THRESHOLD + EDGE, poolField(c));
  if (fluid > 0.0) {
    let t = (c.b + c.a) / max(c.r + c.g, 1e-4);
    let base = mix(vec3f(0.12, 0.42, 0.95), vec3f(0.85, 0.97, 1.0), t);
    colour = mix(colour, shade(base, normalOf(p, reach, 0), 0.7), fluid);
  }

  let solid = smoothstep(THRESHOLD - EDGE, THRESHOLD + EDGE, c.g);
  if (solid > 0.0) {
    let t = c.a / max(c.g, 1e-4);
    let base = mix(vec3f(0.95, 0.5, 0.1), vec3f(1.0, 0.9, 0.55), t);
    colour = mix(colour, shade(base, normalOf(p, reach, 1), 0.2), solid);
  }
  return vec4f(colour, 1.0);
}
`;
