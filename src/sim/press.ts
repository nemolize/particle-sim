import type { Brush } from "./paint";
import type { Pointer } from "./uniforms";

export interface PressEvent {
  pointerId: number;
  isPrimary: boolean;
  button: number;
  buttons: number;
}

const MAIN_BUTTON = 0;
const MAIN_BUTTON_BIT = 1;

/**
 * Turns presses on the canvas into the pointer force and the brush stroke. `pointer`
 * holds the position, which the caller updates before each call.
 */
export class Press {
  private pressId: number | undefined;
  private strokeId: number | undefined;
  private readonly pointer: Pointer;
  private readonly brush: Brush;

  constructor(pointer: Pointer, brush: Brush) {
    this.pointer = pointer;
    this.brush = brush;
  }

  /** A press with `material` draws it; one without pushes or pulls. */
  down(
    event: PressEvent,
    material: number | undefined,
    width: number,
    radius: number,
  ): void {
    if (event.button !== MAIN_BUTTON) return;
    this.pointer.pressed = true;
    this.pressId = event.pointerId;
    if (material === undefined || !event.isPrimary) return;
    this.strokeId = event.pointerId;
    this.brush.start(this.pointer, material, width, radius);
  }

  move(event: PressEvent, width: number): void {
    const { pointerId } = event;
    const held = pointerId === this.pressId || pointerId === this.strokeId;
    // A context menu (macOS Ctrl+click) can swallow the release.
    if (held && (event.buttons & MAIN_BUTTON_BIT) === 0) {
      this.up(event);
      return;
    }
    if (pointerId === this.strokeId) this.brush.move(this.pointer, width);
  }

  up(event: PressEvent): void {
    this.pointer.pressed = false;
    this.pressId = undefined;
    if (event.pointerId !== this.strokeId) return;
    this.strokeId = undefined;
    this.brush.end();
  }
}
