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
