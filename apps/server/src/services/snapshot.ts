import type { Flag, Rule, Segment, Serve, Snapshot, Target, Variation } from '@switchyard/evaluator';
import type { Db } from '../db.js';

type Cached = { version: number; snapshot: Snapshot };

/**
 * Builds the evaluation snapshot for an environment. Each instance keeps the last snapshot per environment and
 * checks the environment's configVersion (one indexed read) per request, so it stays correct across instances.
 * Concurrent requests after a change share one build, and the cache never moves back to an older version.
 */
export class SnapshotStore {
  private readonly cache = new Map<string, Cached>();
  private readonly building = new Map<string, Promise<Snapshot | null>>();
  constructor(private readonly db: Db) {}

  async version(environmentId: string): Promise<number | null> {
    const environment = await this.db.environment.findUnique({
      where: { id: environmentId },
      select: { configVersion: true },
    });
    return environment?.configVersion ?? null;
  }

  async get(environmentId: string): Promise<Snapshot | null> {
    const version = await this.version(environmentId);
    if (version === null) return null;
    const cached = this.cache.get(environmentId);
    if (cached && cached.version >= version) return cached.snapshot;

    let pending = this.building.get(environmentId);
    if (!pending) {
      pending = this.build(environmentId).finally(() => this.building.delete(environmentId));
      this.building.set(environmentId, pending);
    }
    const snapshot = await pending;
    const latest = this.cache.get(environmentId);
    if (snapshot && (!latest || snapshot.version > latest.version)) {
      this.cache.set(environmentId, { version: snapshot.version, snapshot });
    }
    // A build that started before this request's version read can be older; the next request rebuilds.
    return snapshot;
  }

  private async build(environmentId: string): Promise<Snapshot | null> {
    return this.db.$transaction(
      async (tx) => {
        const environment = await tx.environment.findUnique({ where: { id: environmentId } });
        if (!environment) return null;
        const [rows, segments] = await Promise.all([
          tx.flagEnvironment.findMany({ where: { environmentId, flag: { archived: false } }, include: { flag: true } }),
          tx.segment.findMany(),
        ]);
        const flags: Record<string, Flag> = {};
        for (const row of rows) {
          flags[row.flag.key] = {
            key: row.flag.key,
            version: row.version,
            salt: row.flag.salt,
            clientSide: row.flag.clientSide,
            variations: row.flag.variations as Variation[],
            environment: {
              enabled: row.enabled,
              offVariation: row.offVariation,
              targets: row.targets as Target[],
              rules: row.rules as Rule[],
              fallthrough: row.fallthrough as Serve,
            },
          };
        }
        const segmentMap: Record<string, Segment> = {};
        for (const segment of segments) {
          segmentMap[segment.key] = {
            key: segment.key,
            included: segment.included,
            excluded: segment.excluded,
            rules: segment.rules as Segment['rules'],
          };
        }
        return { environment: environment.key, version: environment.configVersion, flags, segments: segmentMap };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
