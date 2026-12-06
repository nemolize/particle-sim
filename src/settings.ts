export const SCENES = [
  "dam",
  "drop",
  "collision",
  "block",
  "splash",
  "tilt",
  "empty",
] as const;
export type Scene = (typeof SCENES)[number];

export const SCENE_LABELS: Record<Scene, string> = {
  dam: "Dam break",
  drop: "Droplet",
  collision: "Colliding blobs",
  block: "Elastic block",
  splash: "Block in a pool",
  tilt: "Tilted block in a pool",
  empty: "Empty",
};

export const TOOLS = ["attract", "repel", "water", "solid", "erase"] as const;
export type Tool = (typeof TOOLS)[number];

export const TOOL_LABELS: Record<Tool, string> = {
  attract: "Attract",
  repel: "Repel",
  water: "Water",
  solid: "Solid",
  erase: "Eraser",
};

export interface Settings {
  scene: Scene;
  tool: Tool;
  /** Bulk stiffness of the fluid: higher is less compressible. */
  stiffness: number;
  solidStiffness: number;
  gravity: number;
  brushRadius: number;
}

export const STIFFNESS_RANGE = { min: 100, max: 800, step: 50 } as const;
/** The top end stays stable on the base time step, measured on the block scene. */
export const SOLID_STIFFNESS_RANGE = { min: 50, max: 250, step: 25 } as const;
export const GRAVITY_RANGE = { min: 0, max: 20, step: 0.5 } as const;
/** Brush radius in domain units (the domain is one unit tall); chosen empirically, no fixed source. */
export const BRUSH_RADIUS_RANGE = { min: 0.01, max: 0.12, step: 0.01 } as const;

export const DEFAULT_SETTINGS: Settings = {
  scene: "dam",
  tool: "attract",
  stiffness: 400,
  solidStiffness: 150,
  gravity: 9.8,
  brushRadius: 0.03,
};

export const asScene = (value: string): Scene | undefined =>
  SCENES.find((scene) => scene === value);
