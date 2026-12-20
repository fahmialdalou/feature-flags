import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hashPassword, PasswordCheckBusy, verifyPassword } from '../auth/crypto.js';
import { LoginThrottle } from '../auth/login-throttle.js';
import { createSession, endSession, requireUser, setSessionCookie, type SessionOptions } from '../auth/session.js';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { audit } from '../services/audit.js';

const credentials = z.object({ email: z.email().max(254).toLowerCase(), password: z.string().min(1).max(200) });

/** Compared against when the email is unknown, so a miss takes as long as a wrong password. */
const dummyHash = hashPassword('switchyard-timing-equaliser');

export type LoginLimits = { perIpPerMinute: number; failuresPerAccount: number; windowMinutes: number };

export const authRoutes: FastifyPluginAsyncZod<{ db: Db; session: SessionOptions; limits: LoginLimits }> = async (
  app,
  { db, session, limits },
) => {
  const throttle = new LoginThrottle(limits.failuresPerAccount, limits.windowMinutes * 60_000);

  app.post(
    '/login',
    {
      schema: { body: credentials },
      // Per address, across all accounts: one client cannot spray passwords over every email.
      config: { rateLimit: { max: limits.perIpPerMinute, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const { email, password } = request.body;
      const wait = throttle.retryAfter(email);
      if (wait !== null) {
        void reply.header('retry-after', String(wait));
        throw new HttpError(429, 'rate_limited', 'Too many failed sign-ins for this account. Try again later.');
      }

      const user = await db.user.findUnique({ where: { email } });
      let valid: boolean;
      try {
        valid = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
      } catch (error) {
        if (error instanceof PasswordCheckBusy) {
          void reply.header('retry-after', '1');
          throw new HttpError(503, 'unavailable', 'Too many sign-ins at once. Try again in a moment.');
        }
        throw error;
      }
      if (!user || !valid) {
        throttle.fail(email);
        request.log.warn({ email, ip: request.ip }, 'failed sign-in');
        throw new HttpError(401, 'unauthenticated', 'Email or password is wrong');
      }

      throttle.succeed(email);
      const created = await db.$transaction(async (tx) => {
        const result = await createSession(tx, user.id, session);
        await audit(tx, user, { action: 'session.created', entityType: 'session', entityKey: user.email });
        return result;
      });
      setSessionCookie(reply, created, session);
      return { id: user.id, email: user.email, name: user.name, role: user.role };
    },
  );

  app.post('/logout', async (request, reply) => {
    await endSession(db, request, reply);
    return reply.status(204).send();
  });

  app.get('/me', async (request) => {
    const user = await requireUser(db, request);
    const record = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    return { id: record.id, email: record.email, name: record.name, role: record.role };
  });
};
