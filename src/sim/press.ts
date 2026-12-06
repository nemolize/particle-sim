import type { Tool } from "@/settings";

import type { Eraser } from "./erase";
import { type Brush, strokeOf } from "./paint";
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
 * Turns presses on the canvas into the pointer force and the brush or eraser stroke.
 * `pointer` holds the position, which the caller updates before each call.
 */
export class Press {
  private pressId: number | undefined;
  private strokeId: number | undefined;
  private readonly pointer: Pointer;
  private readonly brush: Brush;
  private readonly eraser: Eraser;

  constructor(pointer: Pointer, brush: Brush, eraser: Eraser) {
    this.pointer = pointer;
    this.brush = brush;
    this.eraser = eraser;
  }

  down(event: PressEvent, tool: Tool, width: number, radius: number): void {
    if (event.button !== MAIN_BUTTON) return;
    this.pointer.pressed = true;
    this.pressId = event.pointerId;
    if (!event.isPrimary) return;
    this.brush.end();
    this.eraser.end();
    const stroke = strokeOf(tool);
    if (stroke.kind === "push") return;
    this.strokeId = event.pointerId;
    if (stroke.kind === "paint") {
      this.brush.start(this.pointer, stroke.material, width, radius);
    } else {
      this.eraser.start(this.pointer, radius);
    }
  }

  move(event: PressEvent, width: number): void {
    const { pointerId } = event;
    const held = pointerId === this.pressId || pointerId === this.strokeId;
    // A context menu (macOS Ctrl+click) can swallow the release.
    if (held && (event.buttons & MAIN_BUTTON_BIT) === 0) {
      this.up(event);
      return;
    }
    if (pointerId !== this.strokeId) return;
    this.brush.move(this.pointer, width);
    this.eraser.move(this.pointer);
  }

  up(event: PressEvent): void {
    this.pointer.pressed = false;
    this.pressId = undefined;
    if (event.pointerId !== this.strokeId) return;
    this.strokeId = undefined;
    this.brush.end();
    this.eraser.end();
  }
}
