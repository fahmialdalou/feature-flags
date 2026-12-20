import type { AttributeClause, Rule } from '@switchyard/evaluator';
import { can } from '../auth/rbac.js';
import type { Db, Prisma } from '../db.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { audit } from './audit.js';
import type { User } from './flags.js';

type SegmentInput = {
  name: string;
  description: string;
  included: string[];
  excluded: string[];
  rules: Array<{ clauses: AttributeClause[] }>;
};

const view = (segment: SegmentInput) => ({
  name: segment.name,
  description: segment.description,
  included: segment.included,
  excluded: segment.excluded,
  rules: segment.rules,
});

export async function createSegment(db: Db, user: User, input: SegmentInput & { key: string }) {
  if (!can(user.role, 'segment:write')) throw forbidden();
  return db.$transaction(async (tx) => {
    if (await tx.segment.findUnique({ where: { key: input.key } }))
      throw conflict(`Segment ${input.key} already exists`);
    const segment = await tx.segment.create({ data: { ...input, rules: input.rules } });
    await tx.environment.updateMany({ data: { configVersion: { increment: 1 } } });
    await audit(tx, user, {
      action: 'segment.created',
      entityType: 'segment',
      entityKey: input.key,
      after: view(input),
    });
    return segment;
  });
}

/** Protected environments whose live rules use this segment; editing it changes what they serve. */
async function protectedUsers(tx: Prisma.TransactionClient, key: string): Promise<string[]> {
  const rows = await tx.flagEnvironment.findMany({
    where: { environment: { protected: true }, flag: { archived: false } },
    select: { rules: true, environment: { select: { name: true } } },
  });
  const uses = (rules: Rule[]) =>
    rules.some((rule) => rule.clauses.some((clause) => 'segment' in clause && clause.segment === key));
  return [...new Set(rows.filter((row) => uses(row.rules as Rule[])).map((row) => row.environment.name))];
}

export async function updateSegment(
  db: Db,
  user: User,
  key: string,
  patch: { [K in keyof SegmentInput]?: SegmentInput[K] | undefined } & { version: number },
) {
  if (!can(user.role, 'segment:write')) throw forbidden();
  return db.$transaction(async (tx) => {
    const before = await tx.segment.findUnique({ where: { key } });
    if (!before) throw notFound('Segment');
    const environments = await protectedUsers(tx, key);
    if (!can(user.role, 'segment:write', { protected: environments.length > 0 })) {
      throw forbidden(`${environments.join(', ')} uses this segment: only owners can change it`);
    }
    const { version, ...changes } = patch;
    const data = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
    const { count } = await tx.segment.updateMany({
      where: { key, version },
      data: { ...data, ...(changes.rules ? { rules: changes.rules } : {}), version: { increment: 1 } },
    });
    if (count === 0)
      throw conflict('This segment was changed by someone else. Reload and try again.', {
        currentVersion: before.version,
      });
    const after = await tx.segment.findUniqueOrThrow({ where: { key } });
    // Segments are shared, so every environment's snapshot changes.
    await tx.environment.updateMany({ data: { configVersion: { increment: 1 } } });
    await audit(tx, user, {
      action: 'segment.updated',
      entityType: 'segment',
      entityKey: key,
      before: view(before as unknown as SegmentInput),
      after: view(after as unknown as SegmentInput),
    });
    return after;
  });
}
