import { beforeEach, expect, it } from "vitest";

import { BRUSH_RADIUS_RANGE, DEFAULT_SETTINGS } from "@/settings";

import { Eraser } from "./erase";
import { Brush } from "./paint";
import { CANDIDATE_STRIDE, ERASE_STRIDE } from "./params";
import { Press, type PressEvent } from "./press";

const WIDTH = 1;
const RADIUS = DEFAULT_SETTINGS.brushRadius;
const MOUSE: PressEvent = {
  pointerId: 1,
  isPrimary: true,
  button: 0,
  buttons: 1,
};

let pointer = { x: 0, y: 0, pressed: false };
let brush = new Brush();
let eraser = new Eraser();
let press = new Press(pointer, brush, eraser);

beforeEach(() => {
  pointer = { x: 0.3, y: 0.5, pressed: false };
  brush = new Brush();
  eraser = new Eraser();
  press = new Press(pointer, brush, eraser);
});

const moveTo = (x: number, event: Partial<PressEvent> = {}) => {
  pointer.x = x;
  press.move({ ...MOUSE, button: -1, ...event }, WIDTH);
};

it("draws a stroke from press to release with a material", () => {
  press.down(MOUSE, "water", WIDTH, RADIUS);
  expect(pointer.pressed).toBe(true);
  expect(brush.take()).toBeDefined();
  moveTo(0.5);
  expect(brush.take()).toBeDefined();

  press.up({ ...MOUSE, buttons: 0 });
  expect(pointer.pressed).toBe(false);
  moveTo(0.7);
  expect(brush.take()).toBeUndefined();
});

it.each([BRUSH_RADIUS_RANGE.min, BRUSH_RADIUS_RANGE.max])(
  "paints a disc of the radius the press was given (%s)",
  (radius) => {
    press.down(MOUSE, "water", WIDTH, radius);
    const batch = brush.take() ?? new Float32Array();
    let farthest = 0;
    for (let i = 0; i < batch.length; i += CANDIDATE_STRIDE) {
      const x = batch[i] ?? Number.NaN;
      const y = batch[i + 1] ?? Number.NaN;
      farthest = Math.max(farthest, Math.hypot(x - pointer.x, y - pointer.y));
    }
    expect(farthest).toBeLessThanOrEqual(radius);
    expect(farthest).toBeGreaterThan(radius * 0.7);
  },
);

it("presses without drawing or erasing with the pushing tools", () => {
  press.down(MOUSE, "attract", WIDTH, RADIUS);
  expect(pointer.pressed).toBe(true);
  moveTo(0.5);
  expect(brush.take()).toBeUndefined();
  expect(eraser.take()).toBeUndefined();
});

it.each([
  ["middle", 1],
  ["right", 2],
])("does nothing for the %s button", (_, button) => {
  press.down({ ...MOUSE, button }, "water", WIDTH, RADIUS);
  expect(pointer.pressed).toBe(false);
  expect(brush.take()).toBeUndefined();
});

it.each([
  ["a drawing", "water"],
  ["an erasing", "erase"],
  ["a pushing", "attract"],
] as const)("ends %s press when its release went unnoticed", (_, tool) => {
  press.down(MOUSE, tool, WIDTH, RADIUS);
  brush.take();
  eraser.take();
  // Only the right button is still down.
  moveTo(0.5, { buttons: 2 });
  expect(pointer.pressed).toBe(false);
  moveTo(0.7);
  expect(brush.take()).toBeUndefined();
  expect(eraser.take()).toBeUndefined();
});

it("keeps one finger's stroke while a second one presses and lifts", () => {
  const second = { ...MOUSE, pointerId: 2, isPrimary: false };
  press.down(MOUSE, "water", WIDTH, RADIUS);
  brush.take();
  press.down(second, "water", WIDTH, RADIUS);
  expect(brush.take()).toBeUndefined();
  press.up(second);
  moveTo(0.5);
  expect(brush.take()).toBeDefined();
});

it("ignores a hovering pointer that never pressed", () => {
  moveTo(0.5, { buttons: 0 });
  expect(pointer.pressed).toBe(false);
  expect(brush.take()).toBeUndefined();
});

it("erases along a stroke from press to release, only with the eraser", () => {
  press.down(MOUSE, "erase", WIDTH, RADIUS);
  expect(pointer.pressed).toBe(true);
  expect(brush.take()).toBeUndefined();
  expect(eraser.take()).toHaveLength(ERASE_STRIDE);
  moveTo(0.5);
  expect(eraser.take()).toEqual(
    new Float32Array([0.3, 0.5, 0.5, 0.5, RADIUS, 0, 0, 0]),
  );

  press.up({ ...MOUSE, buttons: 0 });
  moveTo(0.7);
  expect(eraser.take()).toBeUndefined();
  expect(brush.take()).toBeUndefined();
});

it("erases with the radius the press was given", () => {
  press.down(MOUSE, "erase", WIDTH, BRUSH_RADIUS_RANGE.max);
  expect(eraser.take()?.[4]).toBeCloseTo(BRUSH_RADIUS_RANGE.max);
});

it("ends a stroke whose release was lost when another begins", () => {
  press.down(MOUSE, "erase", WIDTH, RADIUS);
  eraser.take();
  press.down(MOUSE, "water", WIDTH, RADIUS);
  brush.take();
  moveTo(0.5);
  expect(eraser.take()).toBeUndefined();
  expect(brush.take()).toBeDefined();
});
