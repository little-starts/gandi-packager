import {PackagerError} from './errors';

export interface PCM {channels: Float32Array[]; sampleRate: number}
export const maximumAudioSamples = 32 * 1024 * 1024;
export const audioFailure = (message: string): never => {throw new PackagerError('AUDIO_DECODE', message);};
export function checkPCMSize(frames: number, channels: number) {
  if (!Number.isSafeInteger(frames) || frames < 1 || !Number.isInteger(channels) || channels < 1 || channels > 8 || frames * channels > maximumAudioSamples) {
    throw new PackagerError('AUDIO_SIZE', 'Decoded audio exceeds the 32 million sample limit or has invalid channels.');
  }
}
const tag = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
const imaSteps = [7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
const imaIndexes = [-1,-1,-1,-1,2,4,6,8];

/** RIFF PCM/IEEE-float and the IMA ADPCM variant used by Scratch sounds. */
export function decodeWave(bytes: Uint8Array): PCM {
  if (bytes.length < 12 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') audioFailure('Invalid RIFF/WAVE header.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = view.getUint32(4, true) + 8;
  if (end > bytes.length || end < 12) audioFailure('Truncated RIFF audio.');
  let format = -1, formatSize = 0, data = -1, size = 0, fact: number | undefined;
  for (let cursor = 12; cursor < end;) {
    if (cursor + 8 > end) audioFailure('Truncated RIFF chunk header.');
    const length = view.getUint32(cursor + 4, true), start = cursor + 8;
    if (start + length > end) audioFailure('Truncated RIFF chunk.');
    const name = tag(bytes, cursor);
    if (name === 'fmt ') {if (format !== -1) audioFailure('Duplicate WAVE format chunk.'); format = start; formatSize = length;}
    if (name === 'data') {if (data !== -1) audioFailure('Duplicate WAVE data chunk.'); data = start; size = length;}
    if (name === 'fact' && length >= 4) fact = view.getUint32(start, true);
    cursor = start + length + (length & 1);
    if (cursor > end) audioFailure('Missing RIFF chunk padding.');
  }
  if (format < 0 || formatSize < 16 || data < 0 || !size) audioFailure('Missing WAVE format or samples.');
  let encoding = view.getUint16(format, true);
  const count = view.getUint16(format + 2, true), sampleRate = view.getUint32(format + 4, true), align = view.getUint16(format + 12, true), bits = view.getUint16(format + 14, true);
  if (!sampleRate || sampleRate > 384000 || count < 1 || count > 8) audioFailure('Invalid WAVE channel count or sample rate.');
  if (encoding === 0xfffe) {
    if (formatSize < 40 || view.getUint16(format + 16, true) < 22 ||
        Array.from(bytes.subarray(format + 26, format + 40)).join(',') !== '0,0,0,0,16,0,128,0,0,170,0,56,155,113') audioFailure('Unsupported extensible WAVE format.');
    encoding = view.getUint16(format + 24, true);
  }
  if (encoding === 17) {
    if (bits !== 4 || count > 2 || align < 4 * count || formatSize < 20 || (align - 4 * count) % (4 * count)) audioFailure('Invalid IMA ADPCM block layout.');
    const perBlock = 1 + (align - 4 * count) * 2 / count;
    if (view.getUint16(format + 18, true) !== perBlock || size % align) audioFailure('Truncated or inconsistent IMA ADPCM blocks.');
    const capacity = size / align * perBlock, frames = fact === undefined ? capacity : fact;
    if (frames < capacity - perBlock + 1 || frames > capacity) audioFailure('Invalid IMA ADPCM sample count.');
    checkPCMSize(capacity, count);
    const channels = Array.from({length: count}, () => new Float32Array(capacity));
    for (let block = 0, output = 0; block < size; block += align, output += perBlock) {
      const position = data + block, predictors: number[] = [], indexes: number[] = [];
      for (let channel = 0; channel < count; channel++) {
        predictors[channel] = view.getInt16(position + channel * 4, true); indexes[channel] = bytes[position + channel * 4 + 2];
        if (indexes[channel] > 88 || bytes[position + channel * 4 + 3] !== 0) audioFailure('Invalid IMA ADPCM predictor.');
        channels[channel][output] = predictors[channel] / 32768;
      }
      for (let group = position + count * 4, frame = 1; group < position + align; group += count * 4, frame += 8) {
        for (let channel = 0; channel < count; channel++) for (let nibble = 0; nibble < 8; nibble++) {
          const code = (bytes[group + channel * 4 + (nibble >> 1)] >> ((nibble & 1) * 4)) & 15, step = imaSteps[indexes[channel]];
          const delta = (step >> 3) + ((code & 1) ? step >> 2 : 0) + ((code & 2) ? step >> 1 : 0) + ((code & 4) ? step : 0);
          predictors[channel] = Math.max(-32768, Math.min(32767, predictors[channel] + ((code & 8) ? -delta : delta)));
          indexes[channel] = Math.max(0, Math.min(88, indexes[channel] + imaIndexes[code & 7]));
          channels[channel][output + frame + nibble] = predictors[channel] / 32768;
        }
      }
    }
    return {sampleRate, channels: channels.map(channel => channel.slice(0, frames))};
  }
  if (!((encoding === 1 && [8,16,24,32].includes(bits)) || (encoding === 3 && [32,64].includes(bits)))) audioFailure('Unsupported WAVE encoding.');
  const stride = bits / 8;
  if (align !== stride * count || size % align) audioFailure('Invalid WAVE sample alignment.');
  const frames = size / align; checkPCMSize(frames, count);
  const channels = Array.from({length: count}, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < count; channel++) {
    const offset = data + frame * align + channel * stride;
    let value = encoding === 3 ? (bits === 32 ? view.getFloat32(offset, true) : view.getFloat64(offset, true)) :
      bits === 8 ? (bytes[offset] - 128) / 128 : bits === 16 ? view.getInt16(offset, true) / 32768 :
      bits === 24 ? ((bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16) << 8 >> 8) / 8388608 : view.getInt32(offset, true) / 2147483648;
    if (!Number.isFinite(value)) audioFailure('WAVE contains non-finite samples.');
    channels[channel][frame] = Math.max(-1, Math.min(1, value));
  }
  return {sampleRate, channels};
}

/** Windowed-sinc low-pass resampling, preserving channels and duration. */
export function resamplePCM(input: PCM, sampleRate: number): PCM {
  const sourceFrames = input.channels[0].length, ratio = sampleRate / input.sampleRate, frames = Math.max(1, Math.round(sourceFrames * ratio));
  checkPCMSize(frames, input.channels.length);
  if (sampleRate === input.sampleRate) return input;
  const cutoff = Math.min(1, ratio), radius = Math.ceil(16 / cutoff), phases = 256;
  const filters = Array.from({length: phases}, (_, phase) => {
    const weights = new Float64Array(radius * 2 + 1); let sum = 0;
    for (let tap = -radius; tap <= radius; tap++) {
      const distance = tap - phase / phases, x = Math.PI * distance * cutoff;
      const weight = Math.abs(distance) > radius ? 0 : (x === 0 ? cutoff : Math.sin(x) / (Math.PI * distance)) * (.5 + .5 * Math.cos(Math.PI * distance / radius));
      weights[tap + radius] = weight; sum += weight;
    }
    for (let i = 0; i < weights.length; i++) weights[i] /= sum;
    return weights;
  });
  const channels = input.channels.map(() => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) {
    const position = frame / ratio, center = Math.floor(position), weights = filters[Math.floor((position - center) * phases)];
    for (let channel = 0; channel < channels.length; channel++) {
      let value = 0;
      for (let tap = -radius; tap <= radius; tap++) value += input.channels[channel][Math.max(0, Math.min(sourceFrames - 1, center + tap))] * weights[tap + radius];
      channels[channel][frame] = value;
    }
  }
  return {channels, sampleRate};
}

export function encodeWave(pcm: PCM): Uint8Array {
  const count = pcm.channels.length, frames = pcm.channels[0].length; checkPCMSize(frames, count);
  const bytes = new Uint8Array(44 + frames * count * 2), view = new DataView(bytes.buffer);
  const label = (offset: number, value: string) => {for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);};
  label(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); label(8, 'WAVE'); label(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, count, true); view.setUint32(24, pcm.sampleRate, true); view.setUint32(28, pcm.sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true); view.setUint16(34, 16, true); label(36, 'data'); view.setUint32(40, bytes.length - 44, true);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < count; channel++) {
    const sample = pcm.channels[channel][frame]; if (!Number.isFinite(sample)) audioFailure('Decoder returned a non-finite sample.');
    const value = Math.max(-1, Math.min(1, sample)); view.setInt16(44 + (frame * count + channel) * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  return bytes;
}
