declare module 'gifenc' {
  export function GIFEncoder(): {
    writeFrame(
      data: Uint8Array,
      width: number,
      height: number,
      options: { palette: number[][]; delay: number; repeat: number },
    ): void
    finish(): void
    bytes(): Uint8Array<ArrayBuffer>
  }
  export function quantize(
    data: Uint8ClampedArray,
    maxColors: number,
    options: { format: string },
  ): number[][]
  export function applyPalette(data: Uint8ClampedArray, palette: number[][], format: string): Uint8Array
}
