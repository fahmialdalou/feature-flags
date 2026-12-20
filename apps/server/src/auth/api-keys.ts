import type { FastifyRequest } from 'fastify';
import type { Db, KeyKind } from '../db.js';
import { HttpError } from '../errors.js';
import { digest, randomToken } from './crypto.js';

export type ApiKeyPrincipal = { id: string; kind: KeyKind; environmentId: string };

const PREFIX: Record<KeyKind, string> = { SERVER: 'sy_server_', CLIENT: 'sy_client_' };
const LAST_USED_RESOLUTION_MS = 60_000;

/** Returns the secret once. Only its SHA-256 digest and a short prefix for recognition are stored. */
export function generateApiKey(kind: KeyKind): { secret: string; hash: string; prefix: string } {
  const secret = `${PREFIX[kind]}${randomToken(24)}`;
  return { secret, hash: digest(secret), prefix: secret.slice(0, PREFIX[kind].length + 6) };
}

export async function authenticateApiKey(
  db: Db,
  request: FastifyRequest,
  allowed: KeyKind[],
): Promise<ApiKeyPrincipal> {
  const header = request.headers.authorization ?? '';
  const secret = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!secret) throw new HttpError(401, 'unauthenticated', 'Missing API key');

  const key = await db.apiKey.findUnique({ where: { hash: digest(secret) } });
  if (!key || key.revokedAt) throw new HttpError(401, 'unauthenticated', 'Invalid or revoked API key');
  if (!allowed.includes(key.kind)) {
    throw new HttpError(403, 'forbidden', `This endpoint needs a ${allowed.join(' or ').toLowerCase()} key`);
  }

  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await db.apiKey.updateMany({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  }
  return { id: key.id, kind: key.kind, environmentId: key.environmentId };
}
