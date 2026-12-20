import type { Prisma } from '../db.js';

export type Actor = { id: string | null; email: string };

export type AuditEntry = {
  action: string;
  entityType: 'flag' | 'segment' | 'apiKey' | 'session' | 'user' | 'environment';
  entityKey: string;
  environment?: string | null;
  before?: unknown;
  after?: unknown;
};

const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** Always called inside the transaction that makes the change, so a change without an audit entry cannot commit. */
export async function audit(tx: Prisma.TransactionClient, actor: Actor, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: actor.id,
      actorEmail: actor.email,
      action: entry.action,
      entityType: entry.entityType,
      entityKey: entry.entityKey,
      environment: entry.environment ?? null,
      ...(entry.before === undefined ? {} : { before: toJson(entry.before) }),
      ...(entry.after === undefined ? {} : { after: toJson(entry.after) }),
    },
  });
}
