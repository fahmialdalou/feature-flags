import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../auth/crypto.js';
import { endSession, requireUser, startSession, type SessionOptions } from '../auth/session.js';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { audit } from '../services/audit.js';

const credentials = z.object({ email: z.email().max(254).toLowerCase(), password: z.string().min(1).max(200) });

/** Compared against when the email is unknown, so a miss takes as long as a wrong password. */
const dummyHash = hashPassword('switchyard-timing-equaliser');

export const authRoutes: FastifyPluginAsyncZod<{ db: Db; session: SessionOptions }> = async (app, { db, session }) => {
  app.post(
    '/login',
    {
      schema: { body: credentials },
      config: {
        // Per address and account: one attacker cannot lock everyone out, and one account cannot be guessed at fast.
        rateLimit: {
          hook: 'preHandler',
          max: 10,
          timeWindow: '1 minute',
          keyGenerator: (request) => {
            const email = (request.body as { email?: unknown } | undefined)?.email;
            return `${request.ip}:${typeof email === 'string' ? email.toLowerCase() : ''}`;
          },
        },
      },
    },
    async (request, reply) => {
      const user = await db.user.findUnique({ where: { email: request.body.email } });
      const valid = await verifyPassword(request.body.password, user?.passwordHash ?? (await dummyHash));
      if (!user || !valid) throw new HttpError(401, 'unauthenticated', 'Email or password is wrong');

      await startSession(db, reply, user.id, session);
      await db.$transaction((tx) =>
        audit(tx, user, { action: 'session.created', entityType: 'session', entityKey: user.email }),
      );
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
