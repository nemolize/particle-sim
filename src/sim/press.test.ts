import { beforeEach, expect, it } from "vitest";

import { BRUSH_RADIUS_RANGE, DEFAULT_SETTINGS } from "@/settings";

import { Brush } from "./paint";
import { CANDIDATE_STRIDE, MATERIAL_FLUID } from "./params";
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
let press = new Press(pointer, brush);

beforeEach(() => {
  pointer = { x: 0.3, y: 0.5, pressed: false };
  brush = new Brush();
  press = new Press(pointer, brush);
});

const moveTo = (x: number, event: Partial<PressEvent> = {}) => {
  pointer.x = x;
  press.move({ ...MOUSE, button: -1, ...event }, WIDTH);
};

it("draws a stroke from press to release with a material", () => {
  press.down(MOUSE, MATERIAL_FLUID, WIDTH, RADIUS);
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
    press.down(MOUSE, MATERIAL_FLUID, WIDTH, radius);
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

it("presses without drawing when there is no material", () => {
  press.down(MOUSE, undefined, WIDTH, RADIUS);
  expect(pointer.pressed).toBe(true);
  moveTo(0.5);
  expect(brush.take()).toBeUndefined();
});

it.each([
  ["middle", 1],
  ["right", 2],
])("does nothing for the %s button", (_, button) => {
  press.down({ ...MOUSE, button }, MATERIAL_FLUID, WIDTH, RADIUS);
  expect(pointer.pressed).toBe(false);
  expect(brush.take()).toBeUndefined();
});

it.each([
  ["a drawing", MATERIAL_FLUID],
  ["a pushing", undefined],
])("ends %s press when its release went unnoticed", (_, material) => {
  press.down(MOUSE, material, WIDTH, RADIUS);
  brush.take();
  // Only the right button is still down.
  moveTo(0.5, { buttons: 2 });
  expect(pointer.pressed).toBe(false);
  moveTo(0.7);
  expect(brush.take()).toBeUndefined();
});

it("keeps one finger's stroke while a second one presses and lifts", () => {
  const second = { ...MOUSE, pointerId: 2, isPrimary: false };
  press.down(MOUSE, MATERIAL_FLUID, WIDTH, RADIUS);
  brush.take();
  press.down(second, MATERIAL_FLUID, WIDTH, RADIUS);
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
