import type { Tool } from "@/settings";

import {
  BRUSH_RADIUS,
  CANDIDATE_STRIDE,
  CELL_SIZE,
  MATERIAL_FLUID,
  MATERIAL_SOLID,
  MAX_PAINT_CANDIDATES,
  PARTICLE_SPACING,
} from "./params";

/** The grid zeroes velocity into the outer three cells. */
const WALL = 3 * CELL_SIZE;

const TOOL_MATERIAL: Record<Tool, number | undefined> = {
  attract: undefined,
  repel: undefined,
  water: MATERIAL_FLUID,
  solid: MATERIAL_SOLID,
};

export const materialOf = (tool: Tool): number | undefined =>
  TOOL_MATERIAL[tool];

interface Point {
  x: number;
  y: number;
}

interface Candidate extends Point {
  material: number;
}

const distanceToSegment = (p: Point, from: Point, to: Point): number => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const along =
    length === 0 ? 0 : ((p.x - from.x) * dx + (p.y - from.y) * dy) / length;
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(p.x - from.x - t * dx, p.y - from.y - t * dy);
};

const lattice = (low: number, high: number, size: number): [number, number] => [
  Math.ceil(Math.max(low, WALL) / PARTICLE_SPACING - 0.5),
  Math.floor(Math.min(high, size - WALL) / PARTICLE_SPACING - 0.5),
];

/**
 * Collects the positions a stroke covers until the solver takes them. Positions sit on
 * the lattice the scenes use; whether one is free is decided on the GPU.
 */
export class Brush {
  private last: (Point & { material: number }) | undefined;
  private readonly pending = new Map<string, Candidate>();

  start(point: Point, material: number, width: number): void {
    this.last = { x: point.x, y: point.y, material };
    this.cover(point, point, material, width);
  }

  move(point: Point, width: number): void {
    const { last } = this;
    if (last === undefined) return;
    if (Math.hypot(point.x - last.x, point.y - last.y) < PARTICLE_SPACING) {
      return;
    }
    this.cover(last, point, last.material, width);
    this.last = { x: point.x, y: point.y, material: last.material };
  }

  end(): void {
    this.last = undefined;
  }

  clear(): void {
    this.end();
    this.pending.clear();
  }

  take(): Float32Array | undefined {
    if (this.pending.size === 0) return undefined;
    const count = Math.min(this.pending.size, MAX_PAINT_CANDIDATES);
    const batch = new Float32Array(count * CANDIDATE_STRIDE);
    let index = 0;
    for (const [key, { x, y, material }] of this.pending) {
      if (index === count) break;
      batch.set([x, y, material], index * CANDIDATE_STRIDE);
      this.pending.delete(key);
      index++;
    }
    return batch;
  }

  private cover(from: Point, to: Point, material: number, width: number): void {
    const [left, right] = lattice(
      Math.min(from.x, to.x) - BRUSH_RADIUS,
      Math.max(from.x, to.x) + BRUSH_RADIUS,
      width,
    );
    const [bottom, top] = lattice(
      Math.min(from.y, to.y) - BRUSH_RADIUS,
      Math.max(from.y, to.y) + BRUSH_RADIUS,
      1,
    );
    for (let i = left; i <= right; i++) {
      for (let j = bottom; j <= top; j++) {
        const point = {
          x: (i + 0.5) * PARTICLE_SPACING,
          y: (j + 0.5) * PARTICLE_SPACING,
        };
        if (distanceToSegment(point, from, to) > BRUSH_RADIUS) continue;
        this.pending.set(`${String(i)},${String(j)}`, { ...point, material });
      }
    }
  }
}
