import type { Settings } from "@/settings";

import { domainWidthFor } from "../domain";
import type { Vec2 } from "../motion";
import {
  BIN_CAPACITY,
  CANDIDATE_STRIDE,
  ERASE_STRIDE,
  GRID_ROWS,
  MAX_GRID_COLUMNS,
  PAINT_LIMIT,
  PARTICLE_STRIDE,
} from "../params";
import { countParticles, createParticles } from "../scenes";
import { type Stats, summarize } from "../stats";
import { substepsFor } from "../timestep";
import { packUniforms, type Pointer, UNIFORM_BYTES } from "../uniforms";
import { Painter } from "./painter";
import { Renderer } from "./renderer";
import { COMPUTE_SHADER } from "./shaders";

const WORKGROUP_SIZE = 64;
const FLOAT_BYTES = 4;
const CELL_VALUES = 3;

const workgroups = (items: number): number => Math.ceil(items / WORKGROUP_SIZE);

interface Scenario {
  /** Particles alive; the buffers hold `capacity`. */
  count: number;
  capacity: number;
  /** Columns the particles were last stepped under, the width they are known to fit. */
  columns: number;
  particles: GPUBuffer;
  shifts: GPUBuffer;
  staging: GPUBuffer;
  computeGroup: GPUBindGroup;
  densityGroup: GPUBindGroup;
}

type Pipelines = Record<
  | "clearGrid"
  | "particleToGrid"
  | "updateGrid"
  | "gridToParticle"
  | "clearBins"
  | "fillBins"
  | "chooseShift"
  | "applyShift"
  | "fillOccupancy"
  | "appendPainted"
  | "markErased"
  | "compactErased",
  GPUComputePipeline
>;

interface Resources {
  device: GPUDevice;
  context: GPUCanvasContext;
  uniforms: GPUBuffer;
  grid: GPUBuffer;
  gridVelocity: GPUBuffer;
  binCounts: GPUBuffer;
  binItems: GPUBuffer;
  computeLayout: GPUBindGroupLayout;
  pipelines: Pipelines;
  renderer: Renderer;
  painter: Painter;
}

/** Owns the WebGPU device and runs the MLS-MPM solver and its renderer on it. */
export class Simulator {
  private scenario: Scenario | undefined;
  private reading = false;
  private gridColumns: number;
  /** Set by any domain resize, cleared by `load`, even when the width returns to what it was. */
  private resizedSinceLoad = false;

  private readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;
  private readonly uniforms: GPUBuffer;
  private readonly grid: GPUBuffer;
  private readonly gridVelocity: GPUBuffer;
  private readonly binCounts: GPUBuffer;
  private readonly binItems: GPUBuffer;
  private readonly computeLayout: GPUBindGroupLayout;
  private readonly pipelines: Pipelines;
  private readonly renderer: Renderer;
  private readonly painter: Painter;

  private constructor(resources: Resources, gridColumns: number) {
    this.gridColumns = gridColumns;
    this.device = resources.device;
    this.context = resources.context;
    this.uniforms = resources.uniforms;
    this.grid = resources.grid;
    this.gridVelocity = resources.gridVelocity;
    this.binCounts = resources.binCounts;
    this.binItems = resources.binItems;
    this.computeLayout = resources.computeLayout;
    this.pipelines = resources.pipelines;
    this.renderer = resources.renderer;
    this.painter = resources.painter;
  }

  /**
   * Resolves to undefined when the browser has no usable WebGPU adapter, or when
   * `signal` aborts first. The canvas has one context for every device, and the
   * last `configure` wins, so an aborted create must not reach it.
   */
  static async create(
    canvas: HTMLCanvasElement,
    signal: AbortSignal,
    gridColumns: number,
  ): Promise<Simulator | undefined> {
    const adapter = await navigator.gpu.requestAdapter();
    if (adapter === null) return undefined;
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (context === null || signal.aborted) {
      device.destroy();
      return undefined;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });

    const storage = (size: number): GPUBuffer =>
      device.createBuffer({
        size,
        usage: GPUBufferUsage.STORAGE,
      });
    const uniforms = device.createBuffer({
      size: UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const cells = MAX_GRID_COLUMNS * GRID_ROWS;
    const grid = storage(cells * CELL_VALUES * FLOAT_BYTES);
    const gridVelocity = storage(cells * 2 * FLOAT_BYTES);
    const binCounts = storage(cells * FLOAT_BYTES);
    const binItems = storage(cells * BIN_CAPACITY * FLOAT_BYTES);

    const entry = (
      binding: number,
      type: GPUBufferBindingType,
    ): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type },
    });
    const computeLayout = device.createBindGroupLayout({
      entries: [
        entry(0, "uniform"),
        entry(1, "storage"),
        entry(2, "storage"),
        entry(3, "storage"),
        entry(4, "storage"),
        entry(5, "storage"),
        entry(6, "storage"),
        entry(7, "read-only-storage"),
        entry(8, "storage"),
      ],
    });
    const computeModule = device.createShaderModule({ code: COMPUTE_SHADER });
    const layout = device.createPipelineLayout({
      bindGroupLayouts: [computeLayout],
    });
    const pipeline = (entryPoint: string): GPUComputePipeline =>
      device.createComputePipeline({
        layout,
        compute: { module: computeModule, entryPoint },
      });

    const renderer = new Renderer(device, format);

    return new Simulator(
      {
        device,
        context,
        uniforms,
        grid,
        gridVelocity,
        binCounts,
        binItems,
        computeLayout,
        pipelines: {
          clearGrid: pipeline("clearGrid"),
          particleToGrid: pipeline("particleToGrid"),
          updateGrid: pipeline("updateGrid"),
          gridToParticle: pipeline("gridToParticle"),
          clearBins: pipeline("clearBins"),
          fillBins: pipeline("fillBins"),
          chooseShift: pipeline("chooseShift"),
          applyShift: pipeline("applyShift"),
          fillOccupancy: pipeline("fillOccupancy"),
          appendPainted: pipeline("appendPainted"),
          markErased: pipeline("markErased"),
          compactErased: pipeline("compactErased"),
        },
        renderer,
        painter: new Painter(device),
      },
      gridColumns,
    );
  }

  /** Resize the domain to `gridColumns` cells wide; the loaded scene keeps its layout until `load`. */
  setGridColumns(gridColumns: number): void {
    if (gridColumns !== this.gridColumns) this.resizedSinceLoad = true;
    this.gridColumns = gridColumns;
  }

  get sceneIsStale(): boolean {
    return this.resizedSinceLoad;
  }

  get paintLimitReached(): boolean {
    return (
      this.scenario !== undefined &&
      this.scenario.count >= this.scenario.capacity
    );
  }

  /** Replace the particles with a fresh copy of the scene. */
  load(scene: Settings["scene"]): void {
    this.scenario?.particles.destroy();
    this.scenario?.shifts.destroy();
    this.scenario?.staging.destroy();

    this.resizedSinceLoad = false;
    const data = createParticles(scene, domainWidthFor(this.gridColumns));
    const count = countParticles(data);
    const capacity = count + PAINT_LIMIT;
    const size = capacity * PARTICLE_STRIDE * FLOAT_BYTES;
    const particles = this.device.createBuffer({
      size,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC |
        GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(particles, 0, data);
    const shifts = this.device.createBuffer({
      size: capacity * 2 * FLOAT_BYTES,
      usage: GPUBufferUsage.STORAGE,
    });
    const staging = this.device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const computeGroup = this.device.createBindGroup({
      layout: this.computeLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: { buffer: particles } },
        { binding: 2, resource: { buffer: this.grid } },
        { binding: 3, resource: { buffer: this.gridVelocity } },
        { binding: 4, resource: { buffer: this.binCounts } },
        { binding: 5, resource: { buffer: this.binItems } },
        { binding: 6, resource: { buffer: shifts } },
        { binding: 7, resource: { buffer: this.painter.candidates } },
        { binding: 8, resource: { buffer: this.painter.result } },
      ],
    });
    const densityGroup = this.renderer.densityGroup(particles, this.uniforms);
    this.scenario = {
      count,
      capacity,
      columns: this.gridColumns,
      particles,
      shifts,
      staging,
      computeGroup,
      densityGroup,
    };
  }

  /**
   * Advance one rendered frame under gravity `pull` (units of 1 g) and draw it.
   * `erase` segments remove particles before the step, `paint` appends after it; a stale scene drops both.
   * With `readStats`, the particle buffer is copied back and summarised; resolves undefined when a previous
   * read is still pending or nothing was requested.
   */
  async frame(
    settings: Settings,
    pointer: Pointer,
    pull: Vec2,
    options: {
      step: boolean;
      readStats: boolean;
      paint: Float32Array<ArrayBuffer> | undefined;
      erase: Float32Array<ArrayBuffer> | undefined;
    },
  ): Promise<Stats | undefined> {
    const { scenario } = this;
    if (scenario === undefined) return undefined;

    if (options.erase !== undefined && !this.resizedSinceLoad) {
      await this.erase(scenario, settings, pointer, pull, options.erase);
      if (this.scenario !== scenario) return undefined;
    }
    const paint = this.resizedSinceLoad ? undefined : options.paint;
    const { count } = scenario;
    this.device.queue.writeBuffer(
      this.uniforms,
      0,
      packUniforms(
        settings,
        count,
        pointer,
        pull,
        this.gridColumns,
        paint === undefined ? 0 : paint.length / CANDIDATE_STRIDE,
      ),
    );
    if (paint !== undefined) this.painter.write(paint);
    const encoder = this.device.createCommandEncoder();

    if (options.step) {
      scenario.columns = this.gridColumns;
      const cells = this.gridColumns * GRID_ROWS;
      const pass = encoder.beginComputePass();
      pass.setBindGroup(0, scenario.computeGroup);
      for (let step = 0; step < substepsFor(settings.stiffness); step++) {
        pass.setPipeline(this.pipelines.clearGrid);
        pass.dispatchWorkgroups(workgroups(cells));
        pass.setPipeline(this.pipelines.particleToGrid);
        pass.dispatchWorkgroups(workgroups(scenario.count));
        pass.setPipeline(this.pipelines.updateGrid);
        pass.dispatchWorkgroups(workgroups(cells));
        pass.setPipeline(this.pipelines.gridToParticle);
        pass.dispatchWorkgroups(workgroups(scenario.count));
      }
      pass.setPipeline(this.pipelines.clearBins);
      pass.dispatchWorkgroups(workgroups(cells));
      pass.setPipeline(this.pipelines.fillBins);
      pass.dispatchWorkgroups(workgroups(scenario.count));
      pass.setPipeline(this.pipelines.chooseShift);
      pass.dispatchWorkgroups(workgroups(scenario.count));
      pass.setPipeline(this.pipelines.applyShift);
      pass.dispatchWorkgroups(workgroups(scenario.count));
      pass.end();
    }

    if (paint !== undefined) this.encodePaint(encoder, scenario);

    this.renderer.encode(
      encoder,
      this.context.getCurrentTexture(),
      scenario.densityGroup,
      count,
    );

    const read = options.readStats && !this.reading;
    if (read) {
      encoder.copyBufferToBuffer(
        scenario.particles,
        0,
        scenario.staging,
        0,
        count * PARTICLE_STRIDE * FLOAT_BYTES,
      );
    }
    this.device.queue.submit([encoder.finish()]);
    if (paint !== undefined) {
      scenario.count = (await this.painter.readCount()) ?? scenario.count;
    }
    if (!read) {
      // Callers wait on this, so a slow GPU never gets more frames queued than it can run.
      await this.device.queue.onSubmittedWorkDone();
      return undefined;
    }

    this.reading = true;
    const { columns } = scenario;
    try {
      await scenario.staging.mapAsync(GPUMapMode.READ);
      const stats = summarize(
        new Float32Array(
          scenario.staging.getMappedRange(),
          0,
          count * PARTICLE_STRIDE,
        ).slice(),
        domainWidthFor(columns),
      );
      scenario.staging.unmap();
      return stats;
    } catch {
      // The scene was replaced while the read was pending; its staging buffer is gone.
      return undefined;
    } finally {
      this.reading = false;
    }
  }

  /** Runs on its own submission: the draw below needs the count that is left. */
  private async erase(
    scenario: Scenario,
    settings: Settings,
    pointer: Pointer,
    pull: Vec2,
    segments: Float32Array<ArrayBuffer>,
  ): Promise<void> {
    this.device.queue.writeBuffer(
      this.uniforms,
      0,
      packUniforms(
        settings,
        scenario.count,
        pointer,
        pull,
        this.gridColumns,
        segments.length / ERASE_STRIDE,
      ),
    );
    this.painter.write(segments);
    const encoder = this.device.createCommandEncoder();
    this.encodeErase(encoder, scenario);
    this.device.queue.submit([encoder.finish()]);
    scenario.count = (await this.painter.readCount()) ?? scenario.count;
  }

  private encodeErase(encoder: GPUCommandEncoder, scenario: Scenario): void {
    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, scenario.computeGroup);
    pass.setPipeline(this.pipelines.markErased);
    pass.dispatchWorkgroups(workgroups(scenario.count));
    pass.setPipeline(this.pipelines.compactErased);
    pass.dispatchWorkgroups(1);
    pass.end();
    this.painter.copyCount(encoder);
  }

  private encodePaint(encoder: GPUCommandEncoder, scenario: Scenario): void {
    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, scenario.computeGroup);
    pass.setPipeline(this.pipelines.clearBins);
    pass.dispatchWorkgroups(workgroups(this.gridColumns * GRID_ROWS));
    pass.setPipeline(this.pipelines.fillOccupancy);
    pass.dispatchWorkgroups(workgroups(scenario.count));
    pass.setPipeline(this.pipelines.appendPainted);
    pass.dispatchWorkgroups(1);
    pass.end();
    this.painter.copyCount(encoder);
  }

  destroy(): void {
    this.scenario?.particles.destroy();
    this.scenario?.shifts.destroy();
    this.scenario?.staging.destroy();
    this.renderer.destroy();
    this.painter.destroy();
    this.uniforms.destroy();
    this.grid.destroy();
    this.gridVelocity.destroy();
    this.binCounts.destroy();
    this.binItems.destroy();
    this.device.destroy();
  }
}
