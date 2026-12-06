import { expect, type Locator, type Page, test } from "@playwright/test";

import { BRUSH_RADIUS_RANGE } from "../src/settings";
import { PAINT_LIMIT } from "../src/sim/params";
import { readStat, selectTool, stableReads, startScene } from "./helpers";

const PAINT_TEST_TIMEOUT_MS = 90_000;

const canvasPoint = async (
  page: Page,
  at: { x: number; y: number },
): Promise<{ x: number; y: number }> => {
  const box = await page.getByLabel("Particle simulation").boundingBox();
  if (box === null) throw new Error("no canvas");
  return { x: box.x + box.width * at.x, y: box.y + box.height * at.y };
};

const drag = async (
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> => {
  const start = await canvasPoint(page, from);
  const end = await canvasPoint(page, to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 30 });
  await page.mouse.up();
};

const particles = (stats: Locator) => async (): Promise<number> =>
  readStat(stats, "Particles");

const SETTLED_STATS_MS = 1_500;

const settledCount = async (stats: Locator): Promise<number> => {
  const windowEnd = Date.now() + SETTLED_STATS_MS;
  let count = 0;
  while (Date.now() < windowEnd) count = await particles(stats)();
  return count;
};

for (const { tool, drawsSolid } of [
  { tool: "water" as const, drawsSolid: false },
  { tool: "solid" as const, drawsSolid: true },
]) {
  test(`should add ${tool} by clicking and dragging, and clear it on Reset`, async ({
    page,
  }) => {
    test.setTimeout(PAINT_TEST_TIMEOUT_MS);
    const stats = await startScene(page, "empty");
    await expect.poll(particles(stats)).toBe(0);
    await selectTool(page, tool);

    const press = await canvasPoint(page, { x: 0.3, y: 0.4 });
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();
    await expect.poll(particles(stats)).toBeGreaterThan(100);
    // The disc falls away while the pointer is held still, and is not refilled.
    const held = await settledCount(stats);
    expect(await settledCount(stats)).toBe(held);
    await page.mouse.up();

    await drag(page, { x: 0.2, y: 0.5 }, { x: 0.6, y: 0.5 });
    await expect.poll(particles(stats)).toBeGreaterThan(held * 2);
    await expect
      .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
      .toBeGreaterThanOrEqual(8);
    expect((await readStat(stats, "Solid area")) > 0).toBe(drawsSolid);

    await page.getByRole("button", { name: "Reset" }).click();
    await expect.poll(particles(stats)).toBe(0);
  });
}

test("should paint a larger disc with a larger brush size", async ({
  page,
}) => {
  test.setTimeout(PAINT_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "empty");
  await page.getByRole("button", { name: "Pause" }).click();
  await selectTool(page, "water");
  const size = page.getByLabel("Brush size");

  const clickAt = async (at: { x: number; y: number }): Promise<number> => {
    const before = await settledCount(stats);
    const point = await canvasPoint(page, at);
    await page.mouse.click(point.x, point.y);
    await expect.poll(particles(stats)).toBeGreaterThan(before);
    return (await settledCount(stats)) - before;
  };

  await size.fill(String(BRUSH_RADIUS_RANGE.min));
  const small = await clickAt({ x: 0.3, y: 0.5 });
  await size.fill(String(BRUSH_RADIUS_RANGE.max));
  const large = await clickAt({ x: 0.7, y: 0.5 });
  const ratio = (BRUSH_RADIUS_RANGE.max / BRUSH_RADIUS_RANGE.min) ** 2;
  expect(large / small).toBeGreaterThan(ratio * 0.6);
  expect(large / small).toBeLessThan(ratio * 1.5);

  await selectTool(page, "attract");
  await expect(size).toHaveCount(0);
});

test("should paint while paused, only on free space, and move on Resume", async ({
  page,
}) => {
  test.setTimeout(PAINT_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "empty");
  await page.getByRole("button", { name: "Pause" }).click();
  await selectTool(page, "water");

  await drag(page, { x: 0.3, y: 0.3 }, { x: 0.5, y: 0.3 });
  await expect.poll(particles(stats)).toBeGreaterThan(500);
  const first = await settledCount(stats);
  const height = await readStat(stats, "Mean height");
  await selectTool(page, "solid");
  await drag(page, { x: 0.3, y: 0.3 }, { x: 0.5, y: 0.3 });
  expect(await settledCount(stats)).toBe(first);
  expect(await readStat(stats, "Solid area")).toBe(0);

  await page.getByRole("button", { name: "Resume" }).click();
  await expect
    .poll(async () => readStat(stats, "Mean height"), { timeout: 30_000 })
    .toBeLessThan(height - 0.2);
  await expect(stats).toContainText("Stable");
});

test("should stay stable when solid and water are painted into a pool", async ({
  page,
}) => {
  test.setTimeout(PAINT_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "splash");
  const before = await settledCount(stats);
  for (const tool of ["solid", "water"] as const) {
    await selectTool(page, tool);
    for (const y of [0.55, 0.65, 0.75]) {
      await drag(page, { x: 0.15, y }, { x: 0.65, y: 0.95 });
    }
  }
  await expect.poll(particles(stats)).toBeGreaterThan(before + 1000);
  await expect
    .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
    .toBeGreaterThanOrEqual(12);
});

for (const scene of ["empty", "dam"] as const) {
  test(`should stop adding at the particle limit in the ${scene} scene`, async ({
    page,
  }) => {
    test.setTimeout(PAINT_TEST_TIMEOUT_MS);
    const stats = await startScene(page, scene);
    await page.getByRole("button", { name: "Pause" }).click();
    const start = await settledCount(stats);
    await selectTool(page, "water");
    const limit = page.getByText("Particle limit reached");
    await expect(limit).toHaveCount(0);

    // More rows than the limit needs; the ones past it add nothing.
    for (let row = 0; row < 14; row++) {
      const y = 0.15 + row * 0.06;
      await drag(page, { x: 0.05, y }, { x: 0.7, y });
    }

    await expect(limit).toBeVisible();
    await expect.poll(particles(stats)).toBe(start + PAINT_LIMIT);
    await page.getByRole("button", { name: "Resume" }).click();
    await expect
      .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
      .toBeGreaterThanOrEqual(6);
    await page.getByRole("button", { name: "Reset" }).click();
    await expect.poll(particles(stats)).toBe(start);
    await expect(limit).toHaveCount(0);
  });
}
