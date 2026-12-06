import type { Point } from "./paint";
import { ERASE_STRIDE, MAX_ERASE_SEGMENTS } from "./params";

/** Collects the segments a stroke sweeps until the solver takes them; the GPU removes what lies within reach. */
export class Eraser {
  private last: (Point & { radius: number }) | undefined;
  private pending: number[] = [];

  start(point: Point, radius: number): void {
    this.last = { x: point.x, y: point.y, radius };
    this.push(point, point, radius);
  }

  move(point: Point): void {
    const { last } = this;
    if (last === undefined) return;
    this.push(last, point, last.radius);
    this.last = { ...last, x: point.x, y: point.y };
  }

  end(): void {
    this.last = undefined;
  }

  clear(): void {
    this.end();
    this.pending = [];
  }

  take(): Float32Array<ArrayBuffer> | undefined {
    if (this.pending.length === 0) return undefined;
    const taken = this.pending.splice(0, MAX_ERASE_SEGMENTS * ERASE_STRIDE);
    return new Float32Array(taken);
  }

  private push(from: Point, to: Point, radius: number): void {
    this.pending.push(from.x, from.y, to.x, to.y, radius, 0, 0, 0);
  }
}
