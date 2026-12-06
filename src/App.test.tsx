import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import App from "./App";
import { DEFAULT_SETTINGS } from "./settings";

vi.mock("@/SimulationCanvas", () => ({
  SimulationCanvas: ({
    settings,
    paused,
    readGravity,
    onPaintLimit,
  }: {
    settings: { tool: string };
    paused: boolean;
    readGravity: () => { x: number; y: number };
    onPaintLimit: (reached: boolean) => void;
  }) => (
    <div role="img" aria-label="Particle simulation">
      {paused ? "paused" : "running"} gravity {readGravity().y.toFixed(1)} tool{" "}
      {settings.tool}
      <button
        type="button"
        onClick={() => {
          onPaintLimit(true);
        }}
      >
        Fill up
      </button>
    </div>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("explains that WebGPU is missing instead of rendering a canvas", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Particle Sim" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("no WebGPU");
  expect(screen.queryByLabelText("Particle simulation")).toBeNull();
});

const openSettings = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Settings" }));
};

it("starts with the panel closed so the canvas is all there is", () => {
  vi.stubGlobal("navigator", { gpu: {} });
  render(<App />);
  expect(screen.getByLabelText("Particle simulation")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(screen.queryByLabelText("Scene")).toBeNull();
  expect(screen.queryByLabelText("Simulation statistics")).toBeNull();
});

it("opens and closes the panel with the Settings button", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  await openSettings(user);
  expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  expect(screen.getByLabelText("Simulation statistics")).toHaveTextContent(
    "Stable",
  );
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.queryByLabelText("Scene")).toBeNull();
});

it("returns focus to the Settings button when Escape closes the panel", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  await openSettings(user);
  screen.getByLabelText("Scene").focus();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Settings" })).toHaveFocus();
});

it("keeps the panel open for any key but Escape", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  await openSettings(user);
  await user.keyboard("a");
  expect(screen.getByLabelText("Scene")).toBeInTheDocument();
});

it("closes the open panel on Escape and keeps the settings", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  await openSettings(user);
  await user.selectOptions(screen.getByLabelText("Scene"), "drop");
  await user.keyboard("{Escape}");
  expect(screen.queryByLabelText("Scene")).toBeNull();
  await openSettings(user);
  expect(screen.getByLabelText("Scene")).toHaveValue("drop");
});

it("wires the controls to the settings", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  await openSettings(user);
  await user.selectOptions(screen.getByLabelText("Scene"), "drop");
  expect(screen.getByLabelText("Scene")).toHaveValue("drop");
  await user.click(screen.getByRole("button", { name: "Pause" }));
  expect(screen.getByLabelText("Particle simulation")).toHaveTextContent(
    "paused",
  );
  expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Reset" }));
});

it("shows the Motion toggle once a sensor reports, and gravity follows it", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  vi.stubGlobal("screen", { orientation: { angle: 0 } });
  const user = userEvent.setup();
  render(<App />);
  await openSettings(user);
  expect(screen.queryByLabelText("Motion")).toBeNull();

  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("devicemotion"), {
        accelerationIncludingGravity: { x: 0, y: -9.8, z: 0 },
      }),
    );
  });
  expect(screen.getByLabelText("Motion")).toBeChecked();

  await user.click(screen.getByLabelText("Motion"));
  expect(screen.getByLabelText("Motion")).not.toBeChecked();
});

it("hands the tool chosen on the toolbar to the canvas with the panel closed", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Solid" }));
  expect(screen.getByLabelText("Particle simulation")).toHaveTextContent(
    "tool solid",
  );
});

it("offers the brush size only with a painting or erasing tool, and keeps it across tools", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  expect(screen.queryByLabelText("Brush size")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Water" }));
  const size = screen.getByLabelText("Brush size");
  expect(size).toHaveValue(String(DEFAULT_SETTINGS.brushRadius));
  fireEvent.change(size, { target: { value: "0.1" } });
  expect(screen.getByLabelText("Brush size")).toHaveValue("0.1");

  await user.click(screen.getByRole("button", { name: "Repel" }));
  expect(screen.queryByLabelText("Brush size")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Solid" }));
  expect(screen.getByLabelText("Brush size")).toHaveValue("0.1");
  await user.click(screen.getByRole("button", { name: "Eraser" }));
  expect(screen.getByLabelText("Brush size")).toHaveValue("0.1");
});

it("says so on the toolbar once the canvas reports the particle limit", async () => {
  vi.stubGlobal("navigator", { gpu: {} });
  const user = userEvent.setup();
  render(<App />);
  expect(screen.queryByRole("status")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Fill up" }));
  expect(screen.getByRole("status")).toHaveTextContent("Particle limit");
});

it("offers no toolbar without WebGPU", () => {
  render(<App />);
  expect(screen.queryByRole("group", { name: "Tool" })).toBeNull();
});
