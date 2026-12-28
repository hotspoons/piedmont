/**
 * Room for `n` canopy heights. The bake writes them in quarter metres up to 63, which half a float holds exactly, and
 * a big map has forty million of them. It reads like any other array of numbers; a browser without it gets the whole one.
 */
export function halfFloats(n: number): Float32Array {
  const Half = (globalThis as unknown as { Float16Array?: new (n: number) => unknown }).Float16Array
  return Half ? (new Half(n) as Float32Array) : new Float32Array(n)
}
