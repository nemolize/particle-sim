import { expect, test } from "@playwright/test";

import { BRUSH_RADIUS_RANGE } from "../src/settings";
import { PAINT_LIMIT } from "../src/sim/params";
import {
  drag,
  particles,
  readStat,
  selectTool,
  settledCount,
  stableReads,
  startScene,
} from "./helpers";

const ERASE_TEST_TIMEOUT_MS = 90_000;

test("should erase only what the stroke passes over, and all of it when it covers everything", async ({
  page,
}) => {
  test.setTimeout(ERASE_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "empty");
  await page.getByRole("button", { name: "Pause" }).click();
  await selectTool(page, "water");
  await page.getByLabel("Brush size").fill(String(BRUSH_RADIUS_RANGE.max));
  for (const y of [0.3, 0.4, 0.5]) {
    await drag(page, { x: 0.2, y }, { x: 0.8, y });
  }
  await expect.poll(particles(stats)).toBeGreaterThan(1000);
  const painted = await settledCount(stats);

  await selectTool(page, "erase");
  await expect(page.getByLabel("Brush size")).toBeVisible();
  await page.getByLabel("Brush size").fill(String(BRUSH_RADIUS_RANGE.min));
  await drag(page, { x: 0.5, y: 0.2 }, { x: 0.5, y: 0.6 });
  await expect.poll(particles(stats)).toBeLessThan(painted);
  const partial = await settledCount(stats);
  expect(partial).toBeGreaterThan(painted * 0.5);

  await page.getByLabel("Brush size").fill(String(BRUSH_RADIUS_RANGE.max));
  for (const y of [0.3, 0.4, 0.5]) {
    await drag(page, { x: 0.1, y }, { x: 0.9, y });
  }
  await expect.poll(particles(stats)).toBe(0);
});

test("should erase while the simulation runs and leave the rest stable", async ({
  page,
}) => {
  test.setTimeout(ERASE_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "dam");
  const before = await settledCount(stats);

  await selectTool(page, "erase");
  await drag(page, { x: 0.1, y: 0.9 }, { x: 0.1, y: 0.05 });
  await expect.poll(particles(stats)).toBeLessThan(before);
  expect(await settledCount(stats)).toBeGreaterThan(0);
  await expect
    .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
    .toBeGreaterThanOrEqual(8);
  expect(await readStat(stats, "Mean height")).toBeGreaterThan(0);
});

test("should free the capacity of erased particles for painting again", async ({
  page,
}) => {
  test.setTimeout(ERASE_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "empty");
  await page.getByRole("button", { name: "Pause" }).click();
  await selectTool(page, "water");
  const limit = page.getByText("Particle limit reached");
  for (let row = 0; row < 14; row++) {
    const y = 0.15 + row * 0.06;
    await drag(page, { x: 0.05, y }, { x: 0.7, y });
  }
  await expect(limit).toBeVisible();
  await expect.poll(particles(stats)).toBe(PAINT_LIMIT);

  await selectTool(page, "erase");
  await page.getByLabel("Brush size").fill(String(BRUSH_RADIUS_RANGE.max));
  await drag(page, { x: 0.3, y: 0.1 }, { x: 0.3, y: 0.9 });
  await expect(limit).toHaveCount(0);
  await expect.poll(particles(stats)).toBeLessThan(PAINT_LIMIT);

  await selectTool(page, "water");
  for (let row = 0; row < 14; row++) {
    const y = 0.15 + row * 0.06;
    await drag(page, { x: 0.05, y }, { x: 0.7, y });
  }
  await expect.poll(particles(stats)).toBe(PAINT_LIMIT);
});
