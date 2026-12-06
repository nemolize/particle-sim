import type { Tool } from "@/settings";

import {
  CANDIDATE_STRIDE,
  CELL_SIZE,
  MATERIAL_FLUID,
  MATERIAL_SOLID,
  MAX_PAINT_CANDIDATES,
  PARTICLE_SPACING,
  WALL_CELLS,
} from "./params";

const WALL = WALL_CELLS * CELL_SIZE;

export type Stroke =
  { kind: "push" } | { kind: "paint"; material: number } | { kind: "erase" };

const TOOL_STROKE: Record<Tool, Stroke> = {
  attract: { kind: "push" },
  repel: { kind: "push" },
  water: { kind: "paint", material: MATERIAL_FLUID },
  solid: { kind: "paint", material: MATERIAL_SOLID },
  erase: { kind: "erase" },
};

export const strokeOf = (tool: Tool): Stroke => TOOL_STROKE[tool];

export const showsBrushSize = (tool: Tool): boolean =>
  strokeOf(tool).kind !== "push";

export interface Point {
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
 * Collects the positions a stroke covers until the solver takes them, offering each once
 * per stroke so that a held press cannot refill. The GPU decides whether one is free.
 */
export class Brush {
  private last: (Point & { material: number; radius: number }) | undefined;
  private readonly offered = new Set<string>();
  private readonly pending = new Map<string, Candidate>();

  start(point: Point, material: number, width: number, radius: number): void {
    this.last = { x: point.x, y: point.y, material, radius };
    this.offered.clear();
    this.cover(point, point, material, width, radius);
  }

  move(point: Point, width: number): void {
    const { last } = this;
    if (last === undefined) return;
    this.cover(last, point, last.material, width, last.radius);
    this.last = { ...last, x: point.x, y: point.y };
  }

  end(): void {
    this.last = undefined;
  }

  clear(): void {
    this.end();
    this.pending.clear();
  }

  take(): Float32Array<ArrayBuffer> | undefined {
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

  private cover(
    from: Point,
    to: Point,
    material: number,
    width: number,
    radius: number,
  ): void {
    const [left, right] = lattice(
      Math.min(from.x, to.x) - radius,
      Math.max(from.x, to.x) + radius,
      width,
    );
    const [bottom, top] = lattice(
      Math.min(from.y, to.y) - radius,
      Math.max(from.y, to.y) + radius,
      1,
    );
    for (let i = left; i <= right; i++) {
      for (let j = bottom; j <= top; j++) {
        const point = {
          x: (i + 0.5) * PARTICLE_SPACING,
          y: (j + 0.5) * PARTICLE_SPACING,
        };
        if (distanceToSegment(point, from, to) > radius) continue;
        const key = `${String(i)},${String(j)}`;
        if (this.offered.has(key)) continue;
        this.offered.add(key);
        this.pending.set(key, { ...point, material });
      }
    }
  }
}
