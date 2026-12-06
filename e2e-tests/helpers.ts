import { expect, type Locator, type Page, test } from "@playwright/test";

import { TOOL_LABELS } from "../src/settings";

/** A software fallback adapter cannot present to the canvas, so only hardware counts. */
export const hasUsableWebGpu = (page: Page): Promise<boolean> =>
  page.evaluate(async () => {
    if (!("gpu" in navigator)) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return adapter !== null && !adapter.info.isFallbackAdapter;
  });

export const selectTool = async (
  page: Page,
  tool: keyof typeof TOOL_LABELS,
): Promise<void> => {
  const button = page.getByRole("button", { name: TOOL_LABELS[tool] });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
};

export const openSettings = async (page: Page): Promise<void> => {
  const toggle = page.getByRole("button", { name: "Settings" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
};

export const startScene = async (
  page: Page,
  scene: string,
): Promise<Locator> => {
  await page.goto("/");
  test.skip(
    !(await hasUsableWebGpu(page)),
    "no hardware WebGPU in this browser",
  );
  await openSettings(page);
  await expect(page.getByLabel("Particle simulation")).toHaveAttribute(
    "data-ready",
    "true",
    { timeout: 30_000 },
  );
  await page.getByLabel("Scene").selectOption(scene);
  await page.getByRole("button", { name: "Reset" }).click();
  return page.getByLabel("Simulation statistics");
};

export const readStat = async (
  stats: Locator,
  name: string,
): Promise<number> => {
  const text = await stats.innerText();
  return Number(
    new RegExp(`${name}\\s*([\\d.]+)`).exec(text)?.[1] ?? Number.NaN,
  );
};

export const stableReads = (stats: Locator) => {
  let reads = 0;
  return async (): Promise<number> => {
    reads = (await stats.innerText()).includes("Stable") ? reads + 1 : 0;
    return reads;
  };
};

export const canvasPoint = async (
  page: Page,
  at: { x: number; y: number },
): Promise<{ x: number; y: number }> => {
  const box = await page.getByLabel("Particle simulation").boundingBox();
  if (box === null) throw new Error("no canvas");
  return { x: box.x + box.width * at.x, y: box.y + box.height * at.y };
};

export const drag = async (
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

export const particles = (stats: Locator) => async (): Promise<number> =>
  readStat(stats, "Particles");

const SETTLED_STATS_MS = 1_500;

export const settledCount = async (stats: Locator): Promise<number> => {
  const windowEnd = Date.now() + SETTLED_STATS_MS;
  let count = 0;
  while (Date.now() < windowEnd) count = await particles(stats)();
  return count;
};
