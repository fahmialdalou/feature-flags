import { hashPassword } from '../auth/crypto.js';
import type { Db, Role } from '../db.js';
import { conflict, invalid } from '../errors.js';
import { audit, type Actor } from './audit.js';

/** Setup runs from the command line, outside any session; audit entries name it as the actor. */
export const SETUP_ACTOR: Actor = { id: null, email: 'setup-cli' };

export async function createUser(
  db: Db,
  input: { email: string; name: string; role: Role; password: string },
  actor: Actor = SETUP_ACTOR,
) {
  if (input.password.length < 12) throw invalid('Passwords need at least 12 characters');
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  return db.$transaction(async (tx) => {
    if (await tx.user.findUnique({ where: { email } })) throw conflict(`User ${email} already exists`);
    const user = await tx.user.create({ data: { email, name: input.name, role: input.role, passwordHash } });
    await audit(tx, actor, {
      action: 'user.created',
      entityType: 'user',
      entityKey: email,
      after: { email, name: user.name, role: user.role },
    });
    return user;
  });
}

/**
 * Adds an environment and gives every existing flag a switched-off configuration there, serving the
 * same off variation the flag uses in its first environment.
 */
export async function createEnvironment(
  db: Db,
  input: { key: string; name: string; protected: boolean },
  actor: Actor = SETUP_ACTOR,
) {
  return db.$transaction(async (tx) => {
    if (await tx.environment.findUnique({ where: { key: input.key } })) {
      throw conflict(`Environment ${input.key} already exists`);
    }
    const last = await tx.environment.findFirst({ orderBy: { sortOrder: 'desc' } });
    const environment = await tx.environment.create({
      data: { ...input, sortOrder: (last?.sortOrder ?? -1) + 1 },
    });
    const flags = await tx.flag.findMany({
      include: { environments: { include: { environment: true } } },
    });
    for (const flag of flags) {
      const template = flag.environments.toSorted((a, b) => a.environment.sortOrder - b.environment.sortOrder)[0];
      if (!template) continue;
      await tx.flagEnvironment.create({
        data: {
          flagId: flag.id,
          environmentId: environment.id,
          enabled: false,
          offVariation: template.offVariation,
          fallthrough: { variation: template.offVariation },
        },
      });
    }
    await audit(tx, actor, {
      action: 'environment.created',
      entityType: 'environment',
      entityKey: input.key,
      after: input,
    });
    return environment;
  });
}
