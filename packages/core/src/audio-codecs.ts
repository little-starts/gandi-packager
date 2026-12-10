import {createDecoder} from 'minimp3-wasm';
import wasmURL from 'minimp3-wasm/dist/decoder.opt.wasm?url&inline';
import {stbVorbisOpenMemory, stbVorbisGetFrameFloat} from '@modplayjs/stb-vorbis';
import {audioFailure, checkPCMSize, decodeWave, type PCM} from './audio-pcm';

function gaplessMP3(bytes: Uint8Array, end: number): {start: number; length: number} | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let header = 0; header + 4 < end; header++) {
    if (bytes[header] !== 255 || (bytes[header + 1] & 0xe0) !== 0xe0 || (bytes[header + 1] >> 1 & 3) !== 1) continue;
    const version = bytes[header + 1] >> 3 & 3; if (version === 1) continue;
    const frameSamples = version === 3 ? 1152 : 576;
    const mono = bytes[header + 3] >> 6 === 3, side = version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
    const offset = header + 4 + ((bytes[header + 1] & 1) ? 0 : 2) + side;
    if (offset + 8 > end) continue;
    const tag = String.fromCharCode(...bytes.subarray(offset, offset + 4)); if (tag !== 'Xing' && tag !== 'Info') continue;
    const flags = view.getUint32(offset + 4, false); let cursor = offset + 8, frameCount = 0;
    if (flags & 1) {if (cursor + 4 > end) return; frameCount = view.getUint32(cursor, false); cursor += 4;}
    if (flags & 2) cursor += 4; if (flags & 4) cursor += 100; if (flags & 8) cursor += 4;
    if (cursor + 24 > end || !frameCount || !['LAME', 'Lavc', 'Lavf'].includes(String.fromCharCode(...bytes.subarray(cursor, cursor + 4)))) return;
    const delay = bytes[cursor + 21] * 16 + (bytes[cursor + 22] >> 4), padding = (bytes[cursor + 22] & 15) * 256 + bytes[cursor + 23];
    const length = frameCount * frameSamples - delay - padding;
    // One metadata frame is decoded as silence. minimp3's synthesis delay is
    // 529 samples; LAME's encoded delay/padding describe the original timeline.
    if (length > 0) return {start: frameSamples + delay + 529, length};
  }
}

/** Only trusted codec implementations run in the terminable packaging worker. */
export async function decodeAudio(bytes: Uint8Array): Promise<PCM> {
  if (bytes.length > 32 * 1024 * 1024) audioFailure('Encoded sound exceeds 32 MiB.');
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic === 'RIFF') return decodeWave(bytes);
  const chunks: Float32Array[][] = [];
  let sampleRate = 0, count = 0, frames = 0, trim: {start: number; length: number} | undefined;
  const append = (channels: Float32Array[], rate: number) => {
    const length = channels[0]?.length || 0;
    if (!Number.isInteger(rate) || rate < 1 || rate > 384000 || channels.some(channel => channel.length !== length) ||
        (sampleRate && (sampleRate !== rate || channels.length !== count))) audioFailure('Inconsistent decoded audio stream.');
    sampleRate = rate; count = channels.length; checkPCMSize(frames + length, count); frames += length; chunks.push(channels);
  };
  if (magic === 'OggS') {
    const error = {v: 0}, stream = stbVorbisOpenMemory(bytes, error);
    if (!stream || stream.channels < 1 || stream.channels > 8) audioFailure('Cannot decode Ogg Vorbis audio.');
    const length = {v: 0};
    for (;;) {
      const output = stbVorbisGetFrameFloat(stream!, length);
      if (!output || !length.v) break;
      checkPCMSize(frames + length.v, stream!.channels);
      append(output.slice(0, stream!.channels).map(channel => channel.slice(0, length.v)), stream!.sampleRate);
    }
  } else {
    // The WASM and glue are embedded by Vite; this URL is a data URL, never a CDN.
    const decoder = await createDecoder(bytes, wasmURL);
    trim = gaplessMP3(bytes, Math.min(bytes.length, 4096));
    for (;;) {
      const output = decoder.decode(.5), count = output.numChannels, length = output.numSamples / count;
      if (!output.numSamples) break;
      checkPCMSize(frames + length, count);
      const channels = Array.from({length: count}, (_, channel) => {
        const values = new Float32Array(length); for (let i = 0; i < length; i++) values[i] = output.pcm[i * count + channel] / 32768; return values;
      });
      append(channels, output.samplingRate);
    }
  }
  if (!frames) audioFailure('Sound format is invalid or unsupported. Expected WAVE, MPEG Layer III or Ogg Vorbis.');
  const channels = Array.from({length: count}, () => new Float32Array(frames));
  let cursor = 0;
  for (const chunk of chunks) {for (let channel = 0; channel < count; channel++) channels[channel].set(chunk[channel], cursor); cursor += chunk[0].length;}
  if (trim) {
    if (trim.start + trim.length > frames) audioFailure('MP3 gapless metadata requires missing samples.');
    return {channels: channels.map(channel => channel.slice(trim!.start, trim!.start + trim!.length)), sampleRate};
  }
  return {channels, sampleRate};
}
