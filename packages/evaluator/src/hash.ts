const encoder = new TextEncoder();

/** MurmurHash3 x86 32-bit over UTF-8 bytes. Fast, synchronous and identical in Node and browsers. */
export function murmur3(input: string, seed = 0): number {
  const bytes = encoder.encode(input);
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  let h = seed >>> 0;
  const blocks = bytes.length >> 2;

  for (let i = 0; i < blocks; i++) {
    const offset = i * 4;
    let k =
      (bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24);
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }

  let k = 0;
  const tail = blocks * 4;
  const remainder = bytes.length & 3;
  if (remainder >= 3) k ^= (bytes[tail + 2] ?? 0) << 16;
  if (remainder >= 2) k ^= (bytes[tail + 1] ?? 0) << 8;
  if (remainder >= 1) {
    k ^= bytes[tail] ?? 0;
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
  }

  h ^= bytes.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export const BUCKETS = 100_000;

/**
 * Maps a context to a stable bucket in [0, 100 000). The flag key and salt are part of the input, so the same
 * user lands in unrelated buckets for different flags, and changing the salt reshuffles one flag only.
 */
export function bucket(flagKey: string, salt: string, value: string): number {
  return Math.floor((murmur3(`${flagKey}.${salt}.${value}`) / 0x1_0000_0000) * BUCKETS);
}
