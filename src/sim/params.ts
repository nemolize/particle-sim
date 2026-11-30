/** The domain is one unit tall and as wide as the window's aspect ratio asks. */
export const GRID_ROWS = 128;
export const CELL_SIZE = 1 / GRID_ROWS;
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
 * The drawn density field is a sum of kernels, one per particle. The same kernel and threshold
 * define a void in `voidShare`, so what the statistics call a void is what the picture shows.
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

/** Neighbour bins are one grid cell wide; a bin keeps this many fluid particles and ignores the rest. */
export const BIN_CAPACITY = 16;
/** Reach of the shifting push, in particle spacings; one bin each way around a particle covers it. */
export const SHIFT_REACH_SPACINGS = 2;
/** Reach of the free-surface test, in particle spacings; two bins each way around a particle cover it. */
export const SURFACE_REACH_SPACINGS = 4;
