import { at } from "./array";
import {
  DRAW_THRESHOLD,
  ENCLOSURE_SPACINGS,
  KERNEL_SPACINGS,
  MATERIAL_SOLID,
  OFFSET_F,
  OFFSET_MATERIAL,
  OFFSET_V,
  OFFSET_X,
  PARTICLE_SPACING,
  PARTICLE_STRIDE,
} from "./params";

export interface Stats {
  count: number;
  /** Mean y of all particles in domain units; 0 is the floor. */
  meanHeight: number;
  maxSpeed: number;
  /** Current area of the solid particles, Σ det(F) × spacing²; 0 without solids. */
  solidArea: number;
  /** Empty samples enclosed by dense ones on both sides, as a share of the body. */
  voidShare: number;
  /** False once any value is not finite or a particle has left the domain. */
  healthy: boolean;
}

export const voidShare = (data: Float32Array, width: number): number => {
  const columns = Math.floor(width / PARTICLE_SPACING) + 1;
  const rows = Math.floor(1 / PARTICLE_SPACING) + 1;
  const density = new Float32Array(columns * rows);
  const reach = KERNEL_SPACINGS;
  const count = data.length / PARTICLE_STRIDE;
  for (let i = 0; i < count; i++) {
    const px = at(data, i * PARTICLE_STRIDE + OFFSET_X) / PARTICLE_SPACING;
    const py = at(data, i * PARTICLE_STRIDE + OFFSET_X + 1) / PARTICLE_SPACING;
    if (!(px >= 0 && py >= 0 && px < columns && py < rows)) continue;
    for (let y = Math.ceil(py - reach); y <= Math.floor(py + reach); y++) {
      for (let x = Math.ceil(px - reach); x <= Math.floor(px + reach); x++) {
        if (x < 0 || y < 0 || x >= columns || y >= rows) continue;
        const r2 = ((x - px) ** 2 + (y - py) ** 2) / reach ** 2;
        if (r2 >= 1) continue;
        density[y * columns + x] = at(density, y * columns + x) + (1 - r2) ** 2;
      }
    }
  }
  const dense = (x: number, y: number): boolean =>
    x >= 0 &&
    y >= 0 &&
    x < columns &&
    y < rows &&
    at(density, y * columns + x) >= DRAW_THRESHOLD;
  let body = 0;
  let voids = 0;
  const gap = ENCLOSURE_SPACINGS;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (dense(x, y)) {
        body++;
      } else if (
        (dense(x - gap, y) && dense(x + gap, y)) ||
        (dense(x, y - gap) && dense(x, y + gap))
      ) {
        body++;
        voids++;
      }
    }
  }
  return body === 0 ? 0 : voids / body;
};

/** Summarise a read-back particle buffer. */
export const summarize = (data: Float32Array, width: number): Stats => {
  const count = data.length / PARTICLE_STRIDE;
  let heightSum = 0;
  let maxSpeed = 0;
  let healthy = true;
  let solidArea = 0;
  for (let i = 0; i < count; i++) {
    const base = i * PARTICLE_STRIDE;
    const x = at(data, base + OFFSET_X);
    const y = at(data, base + OFFSET_X + 1);
    const speed = Math.hypot(
      at(data, base + OFFSET_V),
      at(data, base + OFFSET_V + 1),
    );
    const solid = at(data, base + OFFSET_MATERIAL) === MATERIAL_SOLID;
    const f00 = at(data, base + OFFSET_F);
    const f10 = at(data, base + OFFSET_F + 1);
    const f01 = at(data, base + OFFSET_F + 2);
    const f11 = at(data, base + OFFSET_F + 3);
    const deformation = solid ? Math.hypot(f00, f10, f01, f11) : 0;
    if (
      !Number.isFinite(x + y + speed + deformation) ||
      x < -PARTICLE_SPACING ||
      x > width + PARTICLE_SPACING ||
      y < -PARTICLE_SPACING ||
      y > 1 + PARTICLE_SPACING
    ) {
      healthy = false;
      continue;
    }
    heightSum += y;
    maxSpeed = Math.max(maxSpeed, speed);
    if (solid) solidArea += (f00 * f11 - f01 * f10) * PARTICLE_SPACING ** 2;
  }
  return {
    count,
    meanHeight: count === 0 ? 0 : heightSum / count,
    maxSpeed,
    solidArea,
    voidShare: voidShare(data, width),
    healthy,
  };
};
