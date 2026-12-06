import { expect, it } from "vitest";

import { Eraser } from "./erase";
import { ERASE_STRIDE, MAX_ERASE_SEGMENTS } from "./params";

const RADIUS = 0.05;

it("offers a press as a segment of no length", () => {
  const eraser = new Eraser();
  eraser.start({ x: 0.2, y: 0.4 }, RADIUS);
  expect(eraser.take()).toEqual(
    new Float32Array([0.2, 0.4, 0.2, 0.4, RADIUS, 0, 0, 0]),
  );
  expect(eraser.take()).toBeUndefined();
});

it("sweeps a segment from each position to the next, with the radius of the press", () => {
  const eraser = new Eraser();
  eraser.start({ x: 0.2, y: 0.4 }, RADIUS);
  eraser.take();
  eraser.move({ x: 0.3, y: 0.5 });
  eraser.move({ x: 0.5, y: 0.5 });
  expect(eraser.take()).toEqual(
    new Float32Array([
      0.2,
      0.4,
      0.3,
      0.5,
      RADIUS,
      0,
      0,
      0,
      0.3,
      0.5,
      0.5,
      0.5,
      RADIUS,
      0,
      0,
      0,
    ]),
  );
});

it("ignores moves before a press and after its release", () => {
  const eraser = new Eraser();
  eraser.move({ x: 0.1, y: 0.1 });
  expect(eraser.take()).toBeUndefined();
  eraser.start({ x: 0.2, y: 0.4 }, RADIUS);
  eraser.end();
  eraser.take();
  eraser.move({ x: 0.5, y: 0.5 });
  expect(eraser.take()).toBeUndefined();
});

it("hands over at most one frame's segments and keeps the rest for the next", () => {
  const eraser = new Eraser();
  eraser.start({ x: 0, y: 0 }, RADIUS);
  for (let i = 1; i <= MAX_ERASE_SEGMENTS; i++) eraser.move({ x: i, y: 0 });
  expect(eraser.take()).toHaveLength(MAX_ERASE_SEGMENTS * ERASE_STRIDE);
  expect(eraser.take()).toHaveLength(ERASE_STRIDE);
  expect(eraser.take()).toBeUndefined();
});

it("drops what is pending on clear", () => {
  const eraser = new Eraser();
  eraser.start({ x: 0.2, y: 0.4 }, RADIUS);
  eraser.clear();
  expect(eraser.take()).toBeUndefined();
  eraser.move({ x: 0.5, y: 0.5 });
  expect(eraser.take()).toBeUndefined();
});
