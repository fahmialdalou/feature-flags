import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db, Prisma } from '../db.js';
import { audit } from '../services/audit.js';
import { HttpError } from '../errors.js';
import type { User } from '../services/flags.js';
import { digest, randomToken } from './crypto.js';

export const SESSION_COOKIE = 'sy_session';

export type SessionOptions = { ttlHours: number; secureCookie: boolean };

/** Creates the session row inside the caller's transaction; set the cookie only after it commits. */
export async function createSession(
  tx: Prisma.TransactionClient,
  userId: string,
  options: SessionOptions,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + options.ttlHours * 3_600_000);
  await tx.session.create({ data: { id: digest(token), userId, expiresAt } });
  return { token, expiresAt };
}

export function setSessionCookie(
  reply: FastifyReply,
  session: { token: string; expiresAt: Date },
  options: SessionOptions,
) {
  reply.setCookie(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: options.secureCookie,
    sameSite: 'strict',
    path: '/',
    expires: session.expiresAt,
  });
}

/** Ends the session and records it. Returns quietly when there is no session. */
export async function endSession(db: Db, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies[SESSION_COOKIE];
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
  if (!token) return;
  const session = await db.session.findUnique({ where: { id: digest(token) }, include: { user: true } });
  if (!session) return;
  await db.$transaction(async (tx) => {
    await tx.session.deleteMany({ where: { id: session.id } });
    await audit(tx, session.user, { action: 'session.ended', entityType: 'session', entityKey: session.user.email });
  });
}

export async function currentUser(db: Db, request: FastifyRequest): Promise<User | null> {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = await db.session.findUnique({ where: { id: digest(token) }, include: { user: true } });
  if (!session) return null;
  if (session.expiresAt <= new Date()) {
    await db.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  const { user } = session;
  return { id: user.id, email: user.email, role: user.role };
}

export async function requireUser(db: Db, request: FastifyRequest): Promise<User> {
  const user = await currentUser(db, request);
  if (!user) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
  return user;
}
