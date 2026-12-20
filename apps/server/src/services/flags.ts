import type { Rule, Serve, Target, Variation } from '@switchyard/evaluator';
import { randomToken } from '../auth/crypto.js';
import { can } from '../auth/rbac.js';
import type { Db, Prisma, Role } from '../db.js';
import { conflict, forbidden, invalid, notFound } from '../errors.js';
import type { FlagEnvironmentPatch } from '../schemas.js';
import { audit, type Actor } from './audit.js';

export type User = Actor & { id: string; role: Role };

type EnvState = { enabled: boolean; offVariation: string; targets: Target[]; rules: Rule[]; fallthrough: Serve };

const servedVariations = (serve: Serve) =>
  'variation' in serve ? [serve.variation] : serve.rollout.map((e) => e.variation);

/** Checks references a schema cannot: variation keys, segment keys and duplicate rule ids. */
export async function validateEnvironmentState(
  db: Db | Prisma.TransactionClient,
  variations: Variation[],
  state: EnvState,
) {
  const keys = new Set(variations.map((variation) => variation.key));
  const used = [
    state.offVariation,
    ...state.targets.map((target) => target.variation),
    ...state.rules.flatMap((rule) => servedVariations(rule.serve)),
    ...servedVariations(state.fallthrough),
  ];
  const unknown = [...new Set(used.filter((key) => !keys.has(key)))];
  if (unknown.length > 0) throw invalid(`Unknown variation(s): ${unknown.join(', ')}`);

  const ruleIds = state.rules.map((rule) => rule.id);
  if (new Set(ruleIds).size !== ruleIds.length) throw invalid('Rule ids must be unique');

  const targeted = state.targets.flatMap((target) => target.values);
  if (new Set(targeted).size !== targeted.length) throw invalid('A context key can only be targeted once');

  const segmentKeys = [
    ...new Set(
      state.rules.flatMap((rule) => rule.clauses.flatMap((clause) => ('segment' in clause ? [clause.segment] : []))),
    ),
  ];
  if (segmentKeys.length > 0) {
    const found = await db.segment.findMany({ where: { key: { in: segmentKeys } }, select: { key: true } });
    const missing = segmentKeys.filter((key) => !found.some((segment) => segment.key === key));
    if (missing.length > 0) throw invalid(`Unknown segment(s): ${missing.join(', ')}`);
  }
}

export async function createFlag(
  db: Db,
  user: User,
  input: {
    key: string;
    name: string;
    description: string;
    variations: Variation[];
    clientSide: boolean;
    offVariation: string;
    onVariation: string;
  },
) {
  if (!can(user.role, 'flag:create')) throw forbidden();
  const keys = input.variations.map((variation) => variation.key);
  if (new Set(keys).size !== keys.length) throw invalid('Variation keys must be unique');
  for (const key of [input.offVariation, input.onVariation]) {
    if (!keys.includes(key)) throw invalid(`Unknown variation: ${key}`);
  }

  return db.$transaction(async (tx) => {
    if (await tx.flag.findUnique({ where: { key: input.key } })) throw conflict(`Flag ${input.key} already exists`);
    const environments = await tx.environment.findMany();
    const flag = await tx.flag.create({
      data: {
        key: input.key,
        name: input.name,
        description: input.description,
        variations: input.variations,
        clientSide: input.clientSide,
        salt: randomToken(8),
        environments: {
          create: environments.map((environment) => ({
            environmentId: environment.id,
            enabled: false,
            offVariation: input.offVariation,
            fallthrough: { variation: input.onVariation },
          })),
        },
      },
    });
    await tx.environment.updateMany({ data: { configVersion: { increment: 1 } } });
    await audit(tx, user, {
      action: 'flag.created',
      entityType: 'flag',
      entityKey: flag.key,
      after: {
        name: flag.name,
        description: flag.description,
        clientSide: flag.clientSide,
        variations: input.variations,
      },
    });
    return flag;
  });
}

/** True when the flag is switched on in a protected environment, so hiding or exposing it changes what that serves. */
async function liveInProtected(tx: Prisma.TransactionClient, flagId: string) {
  const count = await tx.flagEnvironment.count({ where: { flagId, enabled: true, environment: { protected: true } } });
  return count > 0;
}

export async function updateFlag(
  db: Db,
  user: User,
  key: string,
  patch: {
    name?: string | undefined;
    description?: string | undefined;
    archived?: boolean | undefined;
    clientSide?: boolean | undefined;
  },
) {
  if (!can(user.role, 'flag:update')) throw forbidden();
  return db.$transaction(async (tx) => {
    const before = await tx.flag.findUnique({ where: { key } });
    if (!before) throw notFound('Flag');
    const data = Object.fromEntries(
      Object.entries(patch).filter(
        ([field, value]) => value !== undefined && before[field as keyof typeof before] !== value,
      ),
    );
    if (Object.keys(data).length === 0) return before;

    const servingChange = 'archived' in data || 'clientSide' in data;
    if (servingChange && !can(user.role, 'flag:archive', { protected: await liveInProtected(tx, before.id) })) {
      throw forbidden(
        'This flag is on in a protected environment: only owners can archive it or change who can read it',
      );
    }

    const after = await tx.flag.update({ where: { key }, data });
    if (servingChange) await tx.environment.updateMany({ data: { configVersion: { increment: 1 } } });
    const pick = (flag: typeof before) => ({
      name: flag.name,
      description: flag.description,
      archived: flag.archived,
      clientSide: flag.clientSide,
    });
    await audit(tx, user, {
      action:
        data['archived'] === true ? 'flag.archived' : data['archived'] === false ? 'flag.restored' : 'flag.updated',
      entityType: 'flag',
      entityKey: key,
      before: pick(before),
      after: pick(after),
    });
    return after;
  });
}

export async function updateFlagEnvironment(
  db: Db,
  user: User,
  flagKey: string,
  environmentKey: string,
  patch: FlagEnvironmentPatch,
) {
  return db.$transaction(async (tx) => {
    const environment = await tx.environment.findUnique({ where: { key: environmentKey } });
    if (!environment) throw notFound('Environment');
    if (!can(user.role, 'flag:environment:update', environment)) {
      throw forbidden(
        environment.protected ? `${environment.name} is protected: only owners can change it` : undefined,
      );
    }
    const flag = await tx.flag.findUnique({ where: { key: flagKey } });
    if (!flag) throw notFound('Flag');

    const current = await tx.flagEnvironment.findUniqueOrThrow({
      where: { flagId_environmentId: { flagId: flag.id, environmentId: environment.id } },
    });
    const before: EnvState = {
      enabled: current.enabled,
      offVariation: current.offVariation,
      targets: current.targets as Target[],
      rules: current.rules as Rule[],
      fallthrough: current.fallthrough as Serve,
    };
    const after: EnvState = {
      enabled: patch.enabled ?? before.enabled,
      offVariation: patch.offVariation ?? before.offVariation,
      targets: (patch.targets as Target[] | undefined) ?? before.targets,
      rules: (patch.rules as Rule[] | undefined) ?? before.rules,
      fallthrough: (patch.fallthrough as Serve | undefined) ?? before.fallthrough,
    };
    await validateEnvironmentState(tx, flag.variations as Variation[], after);

    const { count } = await tx.flagEnvironment.updateMany({
      where: { flagId: flag.id, environmentId: environment.id, version: patch.version },
      data: {
        enabled: after.enabled,
        offVariation: after.offVariation,
        targets: after.targets,
        rules: after.rules,
        fallthrough: after.fallthrough,
        version: { increment: 1 },
      },
    });
    if (count === 0) {
      throw conflict('This flag was changed by someone else. Reload and apply your change again.', {
        currentVersion: current.version,
      });
    }
    await tx.environment.update({ where: { id: environment.id }, data: { configVersion: { increment: 1 } } });

    const action =
      patch.enabled !== undefined && patch.enabled !== before.enabled
        ? patch.enabled
          ? 'flag.environment.enabled'
          : 'flag.environment.disabled'
        : 'flag.environment.updated';
    await audit(tx, user, {
      action,
      entityType: 'flag',
      entityKey: flagKey,
      environment: environmentKey,
      before,
      after,
    });
    return { ...after, version: current.version + 1 };
  });
}
