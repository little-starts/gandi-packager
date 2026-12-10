export const projectExtensionManifestPath='extensions/project/manifest.json';
// Bundled editor extensions can contain libraries larger than 2 MiB.
export const maxProjectExtensionBytes=8*1024*1024;
/** [importStart, sourceStart] offsets of dynamic import() expressions analyzed at pack time. */
export type ProjectExtensionImportSlice=[number,number];
export interface ProjectExtensionManifest {
  version:1;
  extensions:Array<{url:string;path:string;sha256:string;imports?:ProjectExtensionImportSlice[]}>;
}
