// What each render pass of one frame costs on the GPU (`GpuGL.profile`), by timestamp queries.
export interface PassTime { name: string; ms: number }
const MOST = 128

export class PassTimer {
  private readonly set: GPUQuerySet
  private readonly out: GPUBuffer
  private readonly d: GPUDevice
  private readonly names: string[] = []
  constructor(d: GPUDevice) {
    this.d = d
    this.set = d.createQuerySet({ type: 'timestamp', count: MOST * 2 })
    this.out = d.createBuffer({ size: MOST * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
  }
  writes(name: string): GPURenderPassTimestampWrites | undefined {
    if (this.names.length >= MOST) return undefined
    const i = this.names.push(name) - 1
    return { querySet: this.set, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 }
  }
  async read(): Promise<PassTime[]> {
    const n = this.names.length
    if (!n) return []
    const enc = this.d.createCommandEncoder(), staging = this.d.createBuffer({ size: n * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    enc.resolveQuerySet(this.set, 0, n * 2, this.out, 0)
    enc.copyBufferToBuffer(this.out, 0, staging, 0, n * 16)
    this.d.queue.submit([enc.finish()])
    await staging.mapAsync(GPUMapMode.READ)
    const t = new BigUint64Array(staging.getMappedRange().slice(0))
    staging.destroy(); this.set.destroy(); this.out.destroy()
    return this.names.map((name, i) => ({ name, ms: Number(t[i * 2 + 1] - t[i * 2]) / 1e6 }))
  }
}
