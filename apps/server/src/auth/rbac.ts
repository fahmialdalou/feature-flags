import type { Role } from '../db.js';

export type Action =
  'read' | 'flag:create' | 'flag:update' | 'flag:environment:update' | 'segment:write' | 'apikey:manage';

const RANK: Record<Role, number> = { VIEWER: 0, EDITOR: 1, OWNER: 2 };

/**
 * Viewers read. Editors change flags and segments, and flag settings in unprotected environments.
 * Protected environments (production) need an owner, both for flag settings and for API keys.
 */
export function can(role: Role, action: Action, environment?: { protected: boolean }): boolean {
  const rank = RANK[role];
  switch (action) {
    case 'read':
      return true;
    case 'flag:create':
    case 'flag:update':
    case 'segment:write':
      return rank >= RANK.EDITOR;
    case 'flag:environment:update':
    case 'apikey:manage':
      return environment?.protected ? rank >= RANK.OWNER : rank >= RANK.EDITOR;
  }
}
