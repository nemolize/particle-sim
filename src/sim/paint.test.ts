import { expect, it } from "vitest";

import { BRUSH_RADIUS_RANGE, DEFAULT_SETTINGS } from "@/settings";

import { domainWidthFor } from "./domain";
import { Brush, showsBrushSize, strokeOf } from "./paint";
import {
  CANDIDATE_STRIDE,
  CELL_SIZE,
  GRID_ROWS,
  MATERIAL_FLUID,
  MATERIAL_SOLID,
  MAX_PAINT_CANDIDATES,
  MIN_GRID_COLUMNS,
  PAINT_LIMIT,
  PARTICLE_SPACING,
  WALL_CELLS,
} from "./params";

const WIDTH = 1;
const RADIUS = DEFAULT_SETTINGS.brushRadius;

it("gives each tool one kind of stroke, drawing a material only with water and solid", () => {
  expect(strokeOf("water")).toEqual({
    kind: "paint",
    material: MATERIAL_FLUID,
  });
  expect(strokeOf("solid")).toEqual({
    kind: "paint",
    material: MATERIAL_SOLID,
  });
  expect(strokeOf("erase")).toEqual({ kind: "erase" });
  expect(strokeOf("attract")).toEqual({ kind: "push" });
  expect(strokeOf("repel")).toEqual({ kind: "push" });
});

it("shows the brush size with the drawing tools and the eraser, not the pushing ones", () => {
  expect(showsBrushSize("water")).toBe(true);
  expect(showsBrushSize("solid")).toBe(true);
  expect(showsBrushSize("erase")).toBe(true);
  expect(showsBrushSize("attract")).toBe(false);
  expect(showsBrushSize("repel")).toBe(false);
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
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_SOLID, WIDTH, RADIUS);
  const points = takeAll(brush);

  const expected = (Math.PI * RADIUS ** 2) / PARTICLE_SPACING ** 2;
  expect(points.length).toBeGreaterThan(expected * 0.9);
  expect(points.length).toBeLessThan(expected * 1.1);
  for (const { x, y, material } of points) {
    expect(Math.hypot(x - 0.5, y - 0.5)).toBeLessThanOrEqual(RADIUS);
    expect((x / PARTICLE_SPACING) % 1).toBeCloseTo(0.5);
    expect((y / PARTICLE_SPACING) % 1).toBeCloseTo(0.5);
    expect(material).toBe(MATERIAL_SOLID);
  }
});

it.each([BRUSH_RADIUS_RANGE.min, BRUSH_RADIUS_RANGE.max])(
  "covers a disc of radius %s when the stroke starts with it",
  (radius) => {
    const brush = new Brush();
    brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH, radius);
    const points = takeAll(brush);

    const expected = (Math.PI * radius ** 2) / PARTICLE_SPACING ** 2;
    expect(points.length).toBeGreaterThan(expected * 0.8);
    expect(points.length).toBeLessThan(expected * 1.2);
    for (const { x, y } of points) {
      expect(Math.hypot(x - 0.5, y - 0.5)).toBeLessThanOrEqual(radius);
    }
  },
);

it("keeps the radius a stroke started with while it moves, and takes a new one on the next", () => {
  const brush = new Brush();
  brush.start(
    { x: 0.3, y: 0.5 },
    MATERIAL_FLUID,
    WIDTH,
    BRUSH_RADIUS_RANGE.min,
  );
  brush.move({ x: 0.6, y: 0.5 }, WIDTH);
  const first = takeAll(brush);
  for (const { y } of first) {
    expect(Math.abs(y - 0.5)).toBeLessThanOrEqual(BRUSH_RADIUS_RANGE.min);
  }

  brush.end();
  brush.start(
    { x: 0.3, y: 0.2 },
    MATERIAL_FLUID,
    WIDTH,
    BRUSH_RADIUS_RANGE.max,
  );
  const second = takeAll(brush);
  expect(Math.max(...second.map(({ y }) => Math.abs(y - 0.2)))).toBeGreaterThan(
    BRUSH_RADIUS_RANGE.min * 2,
  );
});

it("covers the whole path of a fast drag without a gap", () => {
  const brush = new Brush();
  brush.start({ x: 0.2, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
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

it("offers each position once, however a held pointer jitters", () => {
  const brush = new Brush();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
  const disc = takeAll(brush).length;
  const jitter = () => {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      brush.move(
        {
          x: 0.5 + dx * PARTICLE_SPACING,
          y: 0.5 + dy * PARTICLE_SPACING,
        },
        WIDTH,
      );
    }
  };
  jitter();
  // Only the rim the first jitter uncovers is new.
  expect(takeAll(brush).length).toBeLessThan(disc / 2);
  jitter();
  expect(brush.take()).toBeUndefined();
});

it("offers a position again in a new stroke", () => {
  const brush = new Brush();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
  const first = takeAll(brush).length;
  brush.end();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
  expect(takeAll(brush)).toHaveLength(first);
});

it("keeps painting through a drag made of tiny steps", () => {
  const brush = new Brush();
  brush.start({ x: 0.3, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
  takeAll(brush);
  for (let x = 0.3; x <= 0.5; x += PARTICLE_SPACING / 4) {
    brush.move({ x, y: 0.5 }, WIDTH);
  }
  const reached = Math.max(...takeAll(brush).map(({ x }) => x));
  expect(reached).toBeGreaterThan(0.5);
});

it("adds nothing for a move outside a stroke", () => {
  const brush = new Brush();
  brush.move({ x: 0.5, y: 0.5 }, WIDTH);
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
  brush.end();
  takeAll(brush);
  brush.move({ x: 0.7, y: 0.5 }, WIDTH);
  expect(brush.take()).toBeUndefined();
});

it("forgets the waiting positions and the stroke when cleared", () => {
  const brush = new Brush();
  brush.start({ x: 0.5, y: 0.5 }, MATERIAL_FLUID, WIDTH, RADIUS);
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
  brush.start(edge, MATERIAL_FLUID, WIDTH, RADIUS);
  const points = takeAll(brush);
  expect(points.length).toBeGreaterThan(0);
  for (const { x, y } of points) {
    const wall = WALL_CELLS * CELL_SIZE;
    expect(x).toBeGreaterThan(wall);
    expect(x).toBeLessThan(WIDTH - wall);
    expect(y).toBeGreaterThan(wall);
    expect(y).toBeLessThan(1 - wall);
  }
});

it("hands out a long stroke in batches of at most the buffer's size", () => {
  const brush = new Brush();
  brush.start({ x: 0.1, y: 0.2 }, MATERIAL_FLUID, 3, RADIUS);
  brush.move({ x: 2.9, y: 0.2 }, 3);
  const first = brush.take();
  expect(first).toHaveLength(MAX_PAINT_CANDIDATES * CANDIDATE_STRIDE);
  expect(brush.take()).toBeDefined();
});

it("has room for the whole paint limit inside the narrowest domain", () => {
  const inside = (cells: number) => (cells - 2 * WALL_CELLS) * CELL_SIZE;
  const room =
    (inside(MIN_GRID_COLUMNS) * inside(GRID_ROWS)) / PARTICLE_SPACING ** 2;
  expect(domainWidthFor(MIN_GRID_COLUMNS)).toBeLessThan(1);
  expect(room).toBeGreaterThan(PAINT_LIMIT);
});
