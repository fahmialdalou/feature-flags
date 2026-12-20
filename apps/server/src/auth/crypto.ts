import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  length: number,
  options: object,
) => Promise<Buffer>;
const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** Each scrypt call holds about 32 MB, so a burst of sign-ins is queued instead of run all at once. */
const MAX_CONCURRENT = 4;
const MAX_QUEUED = 64;
let running = 0;
const queue: Array<() => void> = [];

export class PasswordCheckBusy extends Error {}

async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    if (queue.length >= MAX_QUEUED) throw new PasswordCheckBusy('Too many sign-ins in progress');
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  running += 1;
  try {
    return await task();
  } finally {
    running -= 1;
    queue.shift()?.();
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await limited(() => scrypt(password, salt, 32, PARAMS));
  return `scrypt$${String(PARAMS.N)}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await limited(() =>
    scrypt(password, Buffer.from(salt, 'base64url'), expected.length, { ...PARAMS, N: Number(n) }),
  );
  return timingSafeEqual(actual, expected);
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Session tokens and API keys are stored as SHA-256 digests; a database leak does not leak credentials. */
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
