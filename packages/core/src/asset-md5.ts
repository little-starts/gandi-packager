/** RFC 1321 digest for Scratch asset identifiers; never used for authentication. */
export function assetMD5(bytes: Uint8Array): string {
  const shifts = [7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21];
  const constants = Array.from({length: 64}, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 4294967296) | 0);
  const length = Math.ceil((bytes.length + 9) / 64) * 64, input = new Uint8Array(length), view = new DataView(input.buffer);
  input.set(bytes); input[bytes.length] = 128; view.setUint32(length - 8, (bytes.length * 8) >>> 0, true); view.setUint32(length - 4, Math.floor(bytes.length / 536870912), true);
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < length; offset += 64) {
    let [a,b,c,d] = state;
    for (let round = 0; round < 64; round++) {
      const group = round >>> 4, index = group === 0 ? round : group === 1 ? (5 * round + 1) % 16 : group === 2 ? (3 * round + 5) % 16 : 7 * round % 16;
      const mix = group === 0 ? (b & c) | (~b & d) : group === 1 ? (d & b) | (~d & c) : group === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const value = (a + mix + constants[round] + view.getInt32(offset + index * 4, true)) | 0, shift = shifts[group * 4 + round % 4];
      const next = (b + ((value << shift) | (value >>> (32 - shift)))) | 0;
      a = d; d = c; c = b; b = next;
    }
    state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0; state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  }
  return state.map(word => Array.from({length: 4}, (_, byte) => ((word >>> (byte * 8)) & 255).toString(16).padStart(2, '0')).join('')).join('');
}
