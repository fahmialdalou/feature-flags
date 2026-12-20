import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import type { User } from '../services/flags.js';
import { digest, randomToken } from './crypto.js';

export const SESSION_COOKIE = 'sy_session';

export type SessionOptions = { ttlHours: number; secureCookie: boolean };

export async function startSession(
  db: Db,
  reply: FastifyReply,
  userId: string,
  options: SessionOptions,
): Promise<void> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + options.ttlHours * 3_600_000);
  await db.session.create({ data: { id: digest(token), userId, expiresAt } });
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: options.secureCookie,
    sameSite: 'strict',
    path: '/',
    expires: expiresAt,
  });
}

export async function endSession(db: Db, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies[SESSION_COOKIE];
  if (token) await db.session.deleteMany({ where: { id: digest(token) } });
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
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
