/** Authoring needs asset bytes, not browser image/audio decoders. Keep the
 * pinned snapshot intact and reject drift in these narrow loader contracts. */
export function retainCompilerMedia(source, kind) {
  source=source.replaceAll('\r\n','\n');
  const costume = `const loadCostumeFromAsset = function (costume, runtime, optVersion) {
    costume.id = costume.id || uid();
    costume.assetId = costume.asset.assetId;`;
  const sound = '    if (!runtime.audioEngine) {';
  const needle = kind === 'costume' ? costume : kind === 'sound' ? sound : null;
  if (!needle || source.split(needle).length !== 2) throw new Error('Pinned media loader changed; review the authoring media overlay.');
  return source.replace(needle, kind === 'costume' ? `${costume}
    // SB3 assets are already normalized. Retain original bytes and metadata;
    // playback creates skins later. Legacy SVG/text-layer conversion still runs.
    if (runtime.packagerCompileOnly && optVersion !== 2 && !costume.textLayerAsset) {
        if (runtime.library && !costume.isRuntimeAsyncLoad && !costume._transient) runtime.library.invalidate();
        runtime.emit('LOAD_ASSETS_PROGRESS', costume);
        return Promise.resolve(costume);
    }` : `    if (runtime.packagerCompileOnly) {
        return Promise.resolve(sound).then(notifyLibrary);
    }
${sound}`);
}
