// Independently authored binary fixture. No project content copied from an upstream test corpus.
const encoder = new TextEncoder();
const join = parts => {const result = new Uint8Array(parts.reduce((n, part) => n + part.length, 0)); let offset = 0; for (const part of parts) {result.set(part, offset); offset += part.length;} return result;};
const uint32 = value => {const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value); return bytes;};
const object = (id, fields) => ({id, fields});

/** A small subset of the Squeak object format, used only to write authored fixtures. */
function table(root) {
  const objects = [], ids = new Map();
  const register = value => {
    if (value === null || typeof value !== 'object' || value instanceof Uint8Array || value instanceof Uint32Array || ids.has(value)) return;
    ids.set(value, objects.length + 1); objects.push(value);
    for (const child of Array.isArray(value) ? value : value.fields) register(child);
  };
  register(root);
  const value = item => {
    if (item === null) return Uint8Array.of(1);
    if (typeof item === 'boolean') return Uint8Array.of(item ? 2 : 3);
    if (typeof item === 'number') return join([Uint8Array.of(4), uint32(item >>> 0)]);
    if (typeof item === 'string') {const bytes = encoder.encode(item); return join([Uint8Array.of(14), uint32(bytes.length), bytes]);}
    if (item instanceof Uint8Array) return join([Uint8Array.of(11), uint32(item.length), item]);
    if (item instanceof Uint32Array) return join([Uint8Array.of(13), uint32(item.length), ...Array.from(item, uint32)]);
    const id = ids.get(item); return Uint8Array.of(99, id >>> 16, id >>> 8 & 255, id & 255);
  };
  return join([encoder.encode('ObjS\u0001Stch\u0001'), uint32(objects.length), ...objects.map(item => {
    if (Array.isArray(item)) return join([Uint8Array.of(20), uint32(item.length), ...item.map(value)]);
    const header = item.id >= 100 ? Uint8Array.of(item.id, 1, item.fields.length) : Uint8Array.of(item.id);
    return join([header, ...item.fields.map(value)]);
  })]);
}

export function sb1Fixture(version = 'ScratchV02', options = {}) {
  const point = (x, y) => object(32, [x, y]);
  const variableInteger = n => n <= 223 ? Uint8Array.of(n) : n <= 7935 ? Uint8Array.of(224 + (n >>> 8), n & 255) : join([Uint8Array.of(255), uint32(n)]);
  const image = (name, size, color) => {
    let bitmap = new Uint32Array(size * size).fill(color);
    if (options.compressed || options.badRun || options.hugeBitmap || options.truncatedRun) bitmap = join([
      variableInteger(options.hugeBitmap ? 0xffffffff : size * size), variableInteger(options.badRun ? 0 : size * size * 4 + 2),
      ...(options.truncatedRun ? [] : [uint32(color)])]);
    return object(162, [name, object(34, [options.hugeDimensions ? 10000000 : options.mismatchedDimensions ? 100000 : size, size, 32, null, bitmap]), point(size / 2, size / 2), null, null, null]);
  };
  const background = image('Authored SB1 backdrop', 8, 0x114477), costume = image('Authored SB1 sprite', 16, 0xe0a020);
  const samples = new Uint8Array(4410), pcm = new DataView(samples.buffer);
  for (let i = 0; i < samples.length / 2; i++) pcm.setInt16(i * 2, Math.round(Math.sin(i * 2 * Math.PI * 440 / 22050) * 16000));
  const sound = object(164, ['Authored SB1 tone', object(109, [null, null, null, samples, 22050]), null, null, 22050, 16, null]);
  const stage = object(125, Array(21).fill(null)), sprite = object(124, Array(21).fill(null));
  Object.assign(stage.fields, {2: [sprite], 6: 'Stage', 7: ['progress', 0], 8: [[point(10, 10), [
    ['EventHatMorph', 'Scratch-StartClicked'], ['setVar:to:', 'progress', 40], ['doAsk', 'Authored SB1 question?'],
    ['doForever', [['changeVar:by:', 'progress', 1], ['wait:elapsed:from:', 1]]]]]],
    9: false, 10: [background, sound], 11: background, 12: 1, 13: 0, 14: 0, 16: [sprite], 17: 100, 18: 60, 20: []});
  Object.assign(sprite.fields, {0: object(33, [232, 172, 248, 188]), 1: stage, 4: 0, 6: 'SB1 sprite', 7: ['local', 7],
    8: [[point(10, 10), [['EventHatMorph', 'Scratch-StartClicked'], ['say:', 'SB1 ready']]]], 9: false,
    10: [costume], 11: costume, 13: point(1, 1), 14: 360, 15: 'normal', 16: 100, 17: 60, 18: false, 20: []});
  const info = table(['author', 'Gandi Packager authored fixture']), data = table(stage);
  return join([encoder.encode(version), uint32(info.length), info, data]);
}
