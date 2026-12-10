declare module 'scratch-svg-renderer' {
  export function loadSvgString(svg: string): SVGSVGElement;
  export function serializeSvgToString(svg: SVGSVGElement, fonts?: boolean): string;
}
declare module '@gandi-vm/costume-metadata' {
  export function parseVectorMetadata(svg: string): [number, number] | null;
}
