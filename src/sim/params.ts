/** The domain is one unit tall and as wide as the window's aspect ratio asks. */
export const GRID_ROWS = 128;
export const CELL_SIZE = 1 / GRID_ROWS;
/** The grid zeroes velocity into the boundary this many cells in from each edge. */
export const WALL_CELLS = 3;
/** The narrowest domain, about 0.39 tall units wide, in which every scene still fits inside the walls. */
export const MIN_GRID_COLUMNS = 50;
/** Sizes the grid buffer, so the window may be at most four times as wide as tall. */
export const MAX_GRID_COLUMNS = 512;
export const FRAME_TIME = 0.01;
/**
 * Fluid stiffness at which `REFERENCE_SUBSTEPS` steps per frame are stable (see `timestep.ts`),
 * a wave-speed-times-step over cell size of about 0.51; measured unstable from about 0.63.
 */
export const REFERENCE_STIFFNESS = 400;
export const REFERENCE_SUBSTEPS = 50;
/** Grid sums are accumulated as `i32` through `atomicAdd`, so floats are scaled by this. */
export const FIXED_POINT_SCALE = 2 ** 16;
/** Particles per cell side; the stress term in the shader assumes four per cell. */
const PARTICLES_PER_CELL_SIDE = 2;
export const PARTICLE_SPACING = CELL_SIZE / PARTICLES_PER_CELL_SIDE;

/**
 * The drawn density field is a sum of kernels, one per particle. `voidShare` uses the same
 * radius and threshold to decide what counts as a void.
 */
export const KERNEL_SPACINGS = 2;
export const KERNEL_RADIUS = PARTICLE_SPACING * KERNEL_SPACINGS;
export const KERNEL_INTERIOR = (Math.PI * KERNEL_SPACINGS ** 2) / 3;
export const DRAW_THRESHOLD = 0.2 * KERNEL_INTERIOR;
export const ENCLOSURE_SPACINGS = 3;

/**
 * Floats per particle, matching the WGSL `Particle` struct: x(2) v(2) C(4) J(1)
 * material(1) F(4), matrices column-major. A fluid ignores F, a solid ignores J.
 */
export const PARTICLE_STRIDE = 14;
export const OFFSET_X = 0;
export const OFFSET_V = 2;
export const OFFSET_J = 8;
export const OFFSET_MATERIAL = 9;
export const OFFSET_F = 10;

export const MATERIAL_FLUID = 0;
export const MATERIAL_SOLID = 1;

/** Radius of the pointer's influence, in domain units (the domain is one unit tall). */
export const POINTER_RADIUS = 0.12;
/** Pointer acceleration at its centre, in domain units per second squared. */
export const POINTER_ACCELERATION = 80;

/** Particles that painting can add to a loaded scene; chosen empirically, no fixed source. */
export const PAINT_LIMIT = 20_000;
/** Candidate positions offered to the GPU in one frame; the rest wait for the next. */
export const MAX_PAINT_CANDIDATES = 8192;
/** Floats per paint candidate, a WGSL `vec4f`: x, y, material, unused. */
export const CANDIDATE_STRIDE = 4;

/** Floats per erase segment, two `vec4f` in the candidates buffer: x0, y0, x1, y1, then the radius and three unused. */
export const ERASE_STRIDE = 8;
export const MAX_ERASE_SEGMENTS = 256;

/**
 * A painted particle is refused where one is closer than this, or its cell already holds
 * four; just under a spacing, so lattice neighbours accept each other.
 */
export const PAINT_CLEARANCE = 0.99 * PARTICLE_SPACING;
export const PARTICLES_PER_CELL = PARTICLES_PER_CELL_SIDE ** 2;

/** Neighbour bins are one grid cell wide; a bin keeps this many fluid particles and ignores the rest. */
export const BIN_CAPACITY = 16;
export const SHIFT_REACH_SPACINGS = 2;
export const SURFACE_REACH_SPACINGS = 4;
export const BIN_REACH = Math.ceil(
  SURFACE_REACH_SPACINGS / PARTICLES_PER_CELL_SIDE,
);
