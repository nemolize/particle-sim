import { expect, type Locator, type Page, test } from "@playwright/test";

import { SCENES, STIFFNESS_RANGE, TOOL_LABELS } from "../src/settings";
import { SENSOR_G } from "../src/sim/motion";
import {
  PAINT_LIMIT,
  PARTICLE_SPACING,
  REFERENCE_STIFFNESS,
} from "../src/sim/params";
import { createParticles } from "../src/sim/scenes";
import { summarize } from "../src/sim/stats";
import { isPreviewTarget } from "./target";

/** A software fallback adapter cannot present to the canvas, so only hardware counts. */
const hasUsableWebGpu = (page: Page): Promise<boolean> =>
  page.evaluate(async () => {
    if (!("gpu" in navigator)) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return adapter !== null && !adapter.info.isFallbackAdapter;
  });

const selectTool = async (
  page: Page,
  tool: keyof typeof TOOL_LABELS,
): Promise<void> => {
  const button = page.getByRole("button", { name: TOOL_LABELS[tool] });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
};

const openSettings = async (page: Page): Promise<void> => {
  const toggle = page.getByRole("button", { name: "Settings" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
};

test("should load the simulator page with its controls", async ({ page }) => {
  await page.goto("/");
  await openSettings(page);

  await expect(page).toHaveTitle("Particle Sim");
  await expect(
    page.getByRole("heading", { name: "Particle Sim" }),
  ).toBeVisible();
  await expect(page.getByLabel("Scene")).toHaveValue("dam");
  await expect(page.getByLabel("Simulation statistics")).toBeVisible();
});

test("should run the dam break without diverging", async ({ page }) => {
  await page.goto("/");
  test.skip(
    !(await hasUsableWebGpu(page)),
    "no hardware WebGPU in this browser",
  );
  await openSettings(page);

  const canvas = page.getByLabel("Particle simulation");
  await expect(canvas).toHaveAttribute("data-ready", "true", {
    timeout: 30_000,
  });
  const stats = page.getByLabel("Simulation statistics");
  await expect(stats).toContainText(/Particles\s*[1-9]\d{3,}/, {
    timeout: 30_000,
  });

  const meanHeight = async (): Promise<number> => {
    const text = await stats.innerText();
    return Number(/Mean height\s*([\d.]+)/.exec(text)?.[1] ?? Number.NaN);
  };
  const before = await meanHeight();
  // The column of water collapses, so its mean height falls well below the start.
  await expect
    .poll(meanHeight, { timeout: 30_000 })
    .toBeLessThan(before - 0.05);
  await expect(stats).toContainText("Stable");
  await expect(page.getByLabel("Frame timing")).toHaveText(
    /[1-9]\d* FPS · \d+\.\d ms/,
  );
});

test("should rebuild the scene when Reset is pressed", async ({ page }) => {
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
  await page.getByLabel("Scene").selectOption("collision");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("button", { name: "Resume" }).click();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByLabel("Simulation statistics")).toContainText(
    "Stable",
  );
});

const startScene = async (page: Page, scene: string): Promise<Locator> => {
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

const readStat = async (stats: Locator, name: string): Promise<number> => {
  const text = await stats.innerText();
  return Number(
    new RegExp(`${name}\\s*([\\d.]+)`).exec(text)?.[1] ?? Number.NaN,
  );
};

const restingSolidArea = async (stats: Locator): Promise<number> => {
  const area = await readStat(stats, "Solid area");
  const speed = await readStat(stats, "Max speed");
  return area > 0 && speed < 0.05 ? area : Number.NaN;
};

/** The lattice includes both edges of a block, so it starts a spacing wider than its side. */
const latticeArea = (side: number): number =>
  ((Math.floor(side / PARTICLE_SPACING) + 1) * PARTICLE_SPACING) ** 2;
const BLOCK_AREA = latticeArea(0.2);
const POOL_BLOCK_AREA = latticeArea(0.15);
const TILTED_BLOCK_AREA = 0.15 ** 2;
const SOLID_TEST_TIMEOUT_MS = 150_000;

const restsWithin =
  (stats: Locator, start: number, low: number, high: number) =>
  async (): Promise<boolean> => {
    const ratio = (await restingSolidArea(stats)) / start;
    return ratio >= low && ratio <= high;
  };

const stableReads = (stats: Locator) => {
  let reads = 0;
  return async (): Promise<number> => {
    reads = (await stats.innerText()).includes("Stable") ? reads + 1 : 0;
    return reads;
  };
};

test("should let a solid block land and recover its shape", async ({
  page,
}) => {
  test.setTimeout(SOLID_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "block");

  await expect
    .poll(restsWithin(stats, BLOCK_AREA, 0.9, 1.1), { timeout: 70_000 })
    .toBe(true);
  await expect(stats).toContainText("Stable");
});

test("should keep a solid block recognisable in a fluid pool", async ({
  page,
}) => {
  test.setTimeout(SOLID_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "splash");

  await expect
    .poll(restsWithin(stats, POOL_BLOCK_AREA, 0.5, 1.5), { timeout: 70_000 })
    .toBe(true);
  await expect(stats).toContainText("Stable");
});

test("should keep a tilted solid block recognisable in a fluid pool", async ({
  page,
}) => {
  test.setTimeout(SOLID_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "tilt");

  await expect
    .poll(restsWithin(stats, TILTED_BLOCK_AREA, 0.5, 1.5), { timeout: 70_000 })
    .toBe(true);
  await expect(stats).toContainText("Stable");
});

/** `x` is the offset from the block's centre in domain units, `y` the fraction of the height from the top. */
const PRESS_AT_BLOCK_CENTRE = { x: 0, y: 0.9 };
/** Beside the resting block, 0.08 from its edge and inside the pointer radius. */
const PRESS_BESIDE_BLOCK = { x: 0.18, y: 0.9 };
const PRESS_OUT_OF_REACH = { x: 0.4, y: 0.9 };
const ATTRACT_REACH_SPEED = 0.3;
const REPEL_REACH_SPEED = 0.2;
const RESTING_SPEED_CEILING = 0.2;
const OUT_OF_REACH_WINDOW_MS = 5_000;

/** Attract pulls a resting block toward its own centre, so only a press beside it moves it. */
const POINTER_MODES = [
  {
    mode: "attract" as const,
    press: PRESS_BESIDE_BLOCK,
    minSpeed: ATTRACT_REACH_SPEED,
  },
  {
    mode: "repel" as const,
    press: PRESS_AT_BLOCK_CENTRE,
    minSpeed: REPEL_REACH_SPEED,
  },
];

const pressOnCanvas = async (
  page: Page,
  press: { x: number; y: number },
): Promise<void> => {
  const canvas = page.getByLabel("Particle simulation");
  // The domain is one unit tall, so a domain unit is the canvas height in pixels.
  const { width, height } = await canvas.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
  }));
  await canvas.hover({
    position: { x: width / 2 + height * press.x, y: height * press.y },
  });
  await page.mouse.down();
};

for (const { mode, press, minSpeed } of POINTER_MODES) {
  for (const stiffness of ["50", "250"]) {
    test(`should stay stable while the pointer is held on a solid (${mode}, stiffness ${stiffness})`, async ({
      page,
    }) => {
      test.setTimeout(SOLID_TEST_TIMEOUT_MS);
      const stats = await startScene(page, "block");
      await page.getByLabel("Solid stiffness").fill(stiffness);
      await selectTool(page, mode);
      await page.getByRole("button", { name: "Reset" }).click();

      await expect
        .poll(async () => restingSolidArea(stats), { timeout: 70_000 })
        .toBeGreaterThan(0);
      await pressOnCanvas(page, press);
      await expect
        .poll(async () => readStat(stats, "Max speed"), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(minSpeed);
      await expect
        .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
        .toBeGreaterThanOrEqual(12);
      await page.mouse.up();
    });
  }
}

test("should leave a solid block at rest when attract is pressed out of its reach", async ({
  page,
}) => {
  test.setTimeout(SOLID_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "block");
  await selectTool(page, "attract");

  await expect
    .poll(async () => restingSolidArea(stats), { timeout: 70_000 })
    .toBeGreaterThan(0);
  await pressOnCanvas(page, PRESS_OUT_OF_REACH);
  let peakSpeed = 0;
  const windowEnd = Date.now() + OUT_OF_REACH_WINDOW_MS;
  while (Date.now() < windowEnd) {
    peakSpeed = Math.max(peakSpeed, await readStat(stats, "Max speed"));
  }
  // A diverged particle drops out of Max speed, so a blow-up would read as rest.
  await expect(stats).toContainText("Stable");
  await page.mouse.up();

  expect(peakSpeed).toBeLessThan(RESTING_SPEED_CEILING);
});

const MAX_FLUID_STIFFNESS = String(STIFFNESS_RANGE.max);
const FLUID_STIFFNESS_TEST_TIMEOUT_MS = 60_000;
const STABLE_READS_AFTER_RESET = 6;

for (const scene of SCENES) {
  test(`should stay stable in the ${scene} scene at the highest fluid stiffness`, async ({
    page,
  }) => {
    test.setTimeout(FLUID_STIFFNESS_TEST_TIMEOUT_MS);
    const stats = await startScene(page, scene);
    await page.getByLabel(/Fluid stiffness/).fill(MAX_FLUID_STIFFNESS);
    await page.getByRole("button", { name: "Reset" }).click();

    await expect
      .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
      .toBeGreaterThanOrEqual(STABLE_READS_AFTER_RESET);
  });
}

const REFERENCE_FLUID_STIFFNESS = String(REFERENCE_STIFFNESS);

for (const scene of SCENES) {
  test(`should stay stable in the ${scene} scene at the reference fluid stiffness`, async ({
    page,
  }) => {
    test.setTimeout(FLUID_STIFFNESS_TEST_TIMEOUT_MS);
    const stats = await startScene(page, scene);
    await page.getByLabel(/Fluid stiffness/).fill(REFERENCE_FLUID_STIFFNESS);
    await page.getByRole("button", { name: "Reset" }).click();

    await expect
      .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
      .toBeGreaterThanOrEqual(STABLE_READS_AFTER_RESET);
  });
}

const VOID_WINDOW_MS = 5_000;
const VOID_SHARE_CEILING = 0.012;

test("should keep few voids in the dam break at the reference fluid stiffness", async ({
  page,
}) => {
  test.setTimeout(FLUID_STIFFNESS_TEST_TIMEOUT_MS);
  const stats = await startScene(page, "dam");
  await page.getByLabel(/Fluid stiffness/).fill(REFERENCE_FLUID_STIFFNESS);
  await page.getByRole("button", { name: "Reset" }).click();

  const reads: number[] = [];
  const windowEnd = Date.now() + VOID_WINDOW_MS;
  while (Date.now() < windowEnd) {
    reads.push(await readStat(stats, "Void share"));
  }
  await expect(stats).toContainText("Stable");

  const mean = reads.reduce((sum, value) => sum + value, 0) / reads.length;
  expect(mean).toBeLessThan(VOID_SHARE_CEILING);
});

const GRAVITY_TEST_TIMEOUT_MS = 60_000;
const SPIKE_COUNT = 10;
const STABLE_READS_AFTER_SPIKES = 6;

const sendAccelerations = (
  page: Page,
  readings: { x: number; y: number }[],
): Promise<void> =>
  page.evaluate(async (readings) => {
    for (const { x, y } of readings) {
      window.dispatchEvent(
        new DeviceMotionEvent("devicemotion", {
          accelerationIncludingGravity: { x, y, z: 0 },
        }),
      );
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, readings);

const startMotionScene = async (page: Page): Promise<Locator> => {
  const stats = await startScene(page, "dam");
  await sendAccelerations(page, [{ x: 0, y: SENSOR_G }]);
  await expect(page.getByLabel("Motion")).toBeChecked();
  return stats;
};

test("should lift the fluid when the device is turned upside down", async ({
  page,
}) => {
  test.setTimeout(GRAVITY_TEST_TIMEOUT_MS);
  const stats = await startMotionScene(page);
  const startHeight = summarize(createParticles("dam", 1), 1).meanHeight;

  await sendAccelerations(page, [{ x: 0, y: -SENSOR_G }]);
  await expect
    .poll(async () => readStat(stats, "Mean height"), { timeout: 30_000 })
    .toBeGreaterThan(startHeight + 0.05);
  await expect(stats).toContainText("Stable");
});

test("should stay stable under alternating 10 g spikes", async ({ page }) => {
  test.setTimeout(GRAVITY_TEST_TIMEOUT_MS);
  const stats = await startMotionScene(page);

  const spikes = Array.from({ length: SPIKE_COUNT }, (_, index) => ({
    x: 0,
    y: (index % 2 === 0 ? 1 : -1) * 10 * SENSOR_G,
  }));
  await sendAccelerations(page, spikes);
  await expect
    .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
    .toBeGreaterThanOrEqual(STABLE_READS_AFTER_SPIKES);
});

const TILT_WINDOW_MS = 5_000;
/** A blow-up reads in the thousands; a fluid hitting a wall reads in the tens. */
const TILT_SPEED_CEILING = 100;

test("should not blow up when the device is tilted 45 degrees to the right", async ({
  page,
}) => {
  test.setTimeout(GRAVITY_TEST_TIMEOUT_MS);
  const stats = await startMotionScene(page);

  const side = SENSOR_G * Math.SQRT1_2;
  await sendAccelerations(page, [{ x: -side, y: side }]);
  // The column of water is still standing when gravity swings sideways.
  await page.getByRole("button", { name: "Reset" }).click();
  let peakSpeed = 0;
  const windowEnd = Date.now() + TILT_WINDOW_MS;
  while (Date.now() < windowEnd) {
    peakSpeed = Math.max(peakSpeed, await readStat(stats, "Max speed"));
  }
  await expect(stats).toContainText("Stable");

  expect(peakSpeed).toBeLessThan(TILT_SPEED_CEILING);
});

test("should not offer Motion on a desktop browser with no motion sensor", async ({
  page,
}) => {
  await page.goto("/");
  await openSettings(page);
  await expect(page.getByLabel("Scene")).toBeVisible();

  await expect(page.getByLabel("Motion")).toHaveCount(0);
});

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`should fill the ${String(viewport.width)}x${String(viewport.height)} viewport with the canvas and no scroll`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.getByLabel("Scene")).toHaveCount(0);

    const canvas = page.getByLabel("Particle simulation");
    const box = await canvas.boundingBox();
    expect(box?.width).toBeCloseTo(viewport.width, 0);
    expect(box?.height).toBeCloseTo(viewport.height, 0);

    await openSettings(page);
    const opened = await canvas.boundingBox();
    expect(opened).toEqual(box);
    const scrolls = await page.evaluate(
      () =>
        document.documentElement.scrollHeight >
          document.documentElement.clientHeight ||
        document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
    );
    expect(scrolls).toBe(false);
  });
}

test("should stay stable and keep filling the window when it is resized after loading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  test.skip(
    !(await hasUsableWebGpu(page)),
    "no hardware WebGPU in this browser",
  );
  await openSettings(page);
  const canvas = page.getByLabel("Particle simulation");
  await expect(canvas).toHaveAttribute("data-ready", "true", {
    timeout: 30_000,
  });
  const stats = page.getByLabel("Simulation statistics");
  // The drop scene's pool spans the domain width, so its size shows whether the layout followed the resize.
  await page.getByLabel("Scene").selectOption("drop");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(stats).toContainText("Stable", { timeout: 30_000 });
  await expect
    .poll(async () => readStat(stats, "Particles"), { timeout: 30_000 })
    .toBeGreaterThan(1000);
  const wideCount = await readStat(stats, "Particles");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => readStat(stats, "Particles"), { timeout: 10_000 })
    .toBeLessThan(wideCount / 2);
  const box = await canvas.boundingBox();
  expect(box?.width).toBeCloseTo(390, 0);
  expect(box?.height).toBeCloseTo(844, 0);
  await expect
    .poll(stableReads(stats), { intervals: [500], timeout: 30_000 })
    .toBeGreaterThanOrEqual(6);
});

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

test("should close the settings panel on Escape", async ({ page }) => {
  await page.goto("/");
  await openSettings(page);
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Scene")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Settings" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

test("should explain a browser without WebGPU", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, "gpu");
  });
  await page.goto("/");

  await expect(page.getByRole("alert")).toContainText("no WebGPU");
});

test("should serve the SPA shell for a deep route with no file on disk", async ({
  page,
}) => {
  await page.goto("/some/deep/route");

  await expect(page).toHaveTitle("Particle Sim");
  await expect(
    page.getByRole("heading", { name: "Particle Sim" }),
  ).toBeVisible();
});

test("should serve the app from hashed production assets", async ({ page }) => {
  test.skip(!isPreviewTarget, "only meaningful against the production build");

  await page.goto("/");

  const scriptSrc =
    (await page.locator('script[type="module"]').getAttribute("src")) ?? "";
  expect(scriptSrc).toMatch(/^\/assets\/index-[\w-]+\.js$/);

  const response = await page.request.get(scriptSrc);
  expect(response.status()).toBe(200);

  const stylesheet = page.locator('link[rel="stylesheet"]');
  await expect(stylesheet).toHaveAttribute(
    "href",
    /^\/assets\/index-[\w-]+\.css$/,
  );
  const stylesheetHref = (await stylesheet.getAttribute("href")) ?? "";
  const stylesheetResponse = await page.request.get(stylesheetHref);
  expect(stylesheetResponse.status()).toBe(200);
  expect(stylesheetResponse.headers()["content-type"]).toMatch(/^text\/css\b/);

  await expect(page.getByRole("heading", { name: "Particle Sim" })).toHaveCSS(
    "font-size",
    "24px",
  );
});
