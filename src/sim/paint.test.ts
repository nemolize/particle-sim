import { expect, it } from "vitest";

import { domainWidthFor } from "./domain";
import { Brush, materialOf } from "./paint";
import {
  BRUSH_RADIUS,
  CANDIDATE_STRIDE,
  CELL_SIZE,
  GRID_ROWS,
  MATERIAL_FLUID,
  MATERIAL_SOLID,
  MAX_PAINT_CANDIDATES,
  MIN_GRID_COLUMNS,
  PAINT_LIMIT,
  PARTICLE_SPACING,
} from "./params";

const WIDTH = 1;

it("draws a material only with the water and solid tools", () => {
  expect(materialOf("water")).toBe(MATERIAL_FLUID);
  expect(materialOf("solid")).toBe(MATERIAL_SOLID);
  expect(materialOf("attract")).toBeUndefined();
  expect(materialOf("repel")).toBeUndefined();
});

const takeAll = (brush: Brush) => {
  const points: { x: number; y: number; material: number }[] = [];
  for (let batch = brush.take(); batch; batch = brush.take()) {
    for (let i = 0; i < batch.length; i += CANDIDATE_STRIDE) {
      points.push({
        x: batch[i] ?? Number.NaN,
        y: batch[i + 1] ?? Number.NaN,
        material: batch[i + 2] ?? Number.NaN,
      });
    }
  }
  return points;
};

it("covers a disc of the brush radius with lattice points of the material", () => {
  const brush = new Brush();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_SOLID, WIDTH);
  const points = takeAll(brush);

  const expected = (Math.PI * BRUSH_RADIUS ** 2) / PARTICLE_SPACING ** 2;
  expect(points.length).toBeGreaterThan(expected * 0.9);
  expect(points.length).toBeLessThan(expected * 1.1);
  for (const { x, y, material } of points) {
    expect(Math.hypot(x - 0.5, y - 0.5)).toBeLessThanOrEqual(BRUSH_RADIUS);
    expect((x / PARTICLE_SPACING) % 1).toBeCloseTo(0.5);
    expect((y / PARTICLE_SPACING) % 1).toBeCloseTo(0.5);
    expect(material).toBe(MATERIAL_SOLID);
  }
});

it("covers the whole path of a fast drag without a gap", () => {
  const brush = new Brush();
  brush.start({ x: 0.2, y: 0.5 }, MATERIAL_FLUID, WIDTH);
  brush.move({ x: 0.8, y: 0.5 }, WIDTH);
  const columns = new Set(
    takeAll(brush).map(({ x }) => Math.floor(x / PARTICLE_SPACING)),
  );
  for (
    let column = Math.ceil(0.2 / PARTICLE_SPACING);
    column < Math.floor(0.8 / PARTICLE_SPACING);
    column++
  ) {
    expect(columns).toContain(column);
  }
});

it("adds nothing for a pointer that stays within a particle spacing", () => {
  const brush = new Brush();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH);
  takeAll(brush);
  brush.move({ x: 0.5 + PARTICLE_SPACING / 2, y: 0.5 }, WIDTH);
  expect(brush.take()).toBeUndefined();
});

it("adds nothing for a move outside a stroke", () => {
  const brush = new Brush();
  brush.move({ x: 0.5, y: 0.5 }, WIDTH);
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH);
  brush.end();
  takeAll(brush);
  brush.move({ x: 0.7, y: 0.5 }, WIDTH);
  expect(brush.take()).toBeUndefined();
});

it("forgets the waiting positions and the stroke when cleared", () => {
  const brush = new Brush();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH);
  brush.clear();
  brush.move({ x: 0.7, y: 0.5 }, WIDTH);
  expect(brush.take()).toBeUndefined();
});

it.each([
  { x: 0.02, y: 0.5 },
  { x: WIDTH - 0.02, y: 0.5 },
  { x: 0.5, y: 0.02 },
  { x: 0.5, y: 0.98 },
])("keeps a press at ($x, $y) off the walls", (edge) => {
  const brush = new Brush();
  brush.start(edge, MATERIAL_FLUID, WIDTH);
  const points = takeAll(brush);
  expect(points.length).toBeGreaterThan(0);
  for (const { x, y } of points) {
    expect(x).toBeGreaterThan(3 * CELL_SIZE);
    expect(x).toBeLessThan(WIDTH - 3 * CELL_SIZE);
    expect(y).toBeGreaterThan(3 * CELL_SIZE);
    expect(y).toBeLessThan(1 - 3 * CELL_SIZE);
  }
});

it("hands out a long stroke in batches of at most the buffer's size", () => {
  const brush = new Brush();
  brush.start({ x: 0.1, y: 0.2 }, MATERIAL_FLUID, 3);
  brush.move({ x: 2.9, y: 0.2 }, 3);
  const first = brush.take();
  expect(first).toHaveLength(MAX_PAINT_CANDIDATES * CANDIDATE_STRIDE);
  expect(brush.take()).toBeDefined();
});

it("has room for the whole paint limit inside the narrowest domain", () => {
  const inside = (cells: number) => (cells - 6) * CELL_SIZE;
  const room =
    (inside(MIN_GRID_COLUMNS) * inside(GRID_ROWS)) / PARTICLE_SPACING ** 2;
  expect(domainWidthFor(MIN_GRID_COLUMNS)).toBeLessThan(1);
  expect(room).toBeGreaterThan(PAINT_LIMIT);
});
