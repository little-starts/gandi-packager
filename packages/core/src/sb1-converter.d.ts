declare module 'scratch-sb1-converter/index.js' {
  export class SB1File {
    constructor(buffer: ArrayBuffer);
    readonly json: import('./types').JsonObject;
    readonly zip: {files: Record<string, {bytes: Uint8Array}>};
    images(): Array<{extension: string; width: number; height: number;
      image: {bytes: {value: Uint8Array | Uint32Array}; depth: number} | null}>;
    sounds(): Array<{sampleCount: number}>;
  }
}
