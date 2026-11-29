import { BACKGROUND, COMPOSITE_SHADER, DENSITY_SHADER } from "./renderShaders";

const DENSITY_FORMAT: GPUTextureFormat = "rgba16float";
const ADD: GPUBlendComponent = {
  srcFactor: "one",
  dstFactor: "one",
  operation: "add",
};

export class Renderer {
  private density: GPUTexture | undefined;
  private readonly sampler: GPUSampler;
  private compositeGroup: GPUBindGroup | undefined;

  private readonly device: GPUDevice;
  private readonly densityPipeline: GPURenderPipeline;
  private readonly compositePipeline: GPURenderPipeline;

  constructor(device: GPUDevice, format: GPUTextureFormat) {
    this.device = device;
    this.sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
    });
    const densityModule = device.createShaderModule({ code: DENSITY_SHADER });
    this.densityPipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: densityModule, entryPoint: "vertexMain" },
      fragment: {
        module: densityModule,
        entryPoint: "fragmentMain",
        targets: [
          { format: DENSITY_FORMAT, blend: { color: ADD, alpha: ADD } },
        ],
      },
      primitive: { topology: "triangle-list" },
    });
    const compositeModule = device.createShaderModule({
      code: COMPOSITE_SHADER,
    });
    this.compositePipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: compositeModule, entryPoint: "vertexMain" },
      fragment: {
        module: compositeModule,
        entryPoint: "fragmentMain",
        targets: [{ format }],
      },
      primitive: { topology: "triangle-list" },
    });
  }

  densityGroup(particles: GPUBuffer, uniforms: GPUBuffer): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.densityPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: particles } },
        { binding: 1, resource: { buffer: uniforms } },
      ],
    });
  }

  encode(
    encoder: GPUCommandEncoder,
    target: GPUTexture,
    group: GPUBindGroup,
    count: number,
  ): void {
    // Half the target's size: the field is smooth, so it needs no more, and it costs a quarter.
    const width = Math.ceil(target.width / 2);
    const height = Math.ceil(target.height / 2);
    if (this.density?.width !== width || this.density.height !== height) {
      this.density?.destroy();
      this.density = this.device.createTexture({
        size: { width, height },
        format: DENSITY_FORMAT,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.compositeGroup = this.device.createBindGroup({
        layout: this.compositePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.density.createView() },
          { binding: 1, resource: this.sampler },
        ],
      });
    }

    const accumulate = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.density.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    accumulate.setPipeline(this.densityPipeline);
    accumulate.setBindGroup(0, group);
    accumulate.draw(6, count);
    accumulate.end();

    const composite = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: target.createView(),
          clearValue: BACKGROUND,
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    composite.setPipeline(this.compositePipeline);
    composite.setBindGroup(0, this.compositeGroup);
    composite.draw(3);
    composite.end();
  }

  destroy(): void {
    this.density?.destroy();
  }
}
