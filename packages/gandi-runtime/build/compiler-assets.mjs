/** Label each trusted parser request without changing its scheduling or bytes. */
export function labelCompilerAssets(source) {
  source=source.replaceAll('\r\n','\n');
  const replacements=[
    ['.then(() => loadCostume(costumeMd5Ext, costume, runtime)));',
      ".then(() => loadCostume(costumeMd5Ext, costume, runtime)), {kind: 'costume', target: object.name, name: costume.name, path: costumeMd5Ext});"],
    ['.then(() => loadSound(sound, runtime, assets.soundBank)));',
      ".then(() => loadSound(sound, runtime, assets.soundBank)), {kind: 'sound', target: object.name, name: sound.name, path: sound.md5});"]
  ];
  for(const [before,after]of replacements){
    if(source.split(before).length!==2)throw new Error('Pinned asset parser changed; review the compiler request labels.');
    source=source.replace(before,after);
  }
  return source;
}
