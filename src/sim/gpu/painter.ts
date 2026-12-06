import { CANDIDATE_STRIDE, MAX_PAINT_CANDIDATES } from "../params";

const FLOAT_BYTES = 4;
const COUNT_BYTES = 4;

export class Painter {
  readonly candidates: GPUBuffer;
  readonly result: GPUBuffer;
  private readonly staging: GPUBuffer;
  private readonly device: GPUDevice;

  constructor(device: GPUDevice) {
    this.device = device;
    this.candidates = device.createBuffer({
      size: MAX_PAINT_CANDIDATES * CANDIDATE_STRIDE * FLOAT_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.result = device.createBuffer({
      size: COUNT_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.staging = device.createBuffer({
      size: COUNT_BYTES,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
  }

  /** Paint candidates and erase segments share the buffer; each is consumed in the submission that follows its write. */
  write(batch: Float32Array<ArrayBuffer>): void {
    this.device.queue.writeBuffer(this.candidates, 0, batch);
  }

  copyCount(encoder: GPUCommandEncoder): void {
    encoder.copyBufferToBuffer(this.result, 0, this.staging, 0, COUNT_BYTES);
  }

  async readCount(): Promise<number | undefined> {
    try {
      await this.staging.mapAsync(GPUMapMode.READ);
      const [count] = new Uint32Array(this.staging.getMappedRange());
      this.staging.unmap();
      return count;
    } catch {
      // The device is going away.
      return undefined;
    }
  }

  destroy(): void {
    this.candidates.destroy();
    this.result.destroy();
    this.staging.destroy();
  }
}
