import type { Role } from '../db.js';

export type Action =
  | 'read'
  | 'flag:create'
  | 'flag:update'
  | 'flag:archive'
  | 'flag:environment:update'
  | 'segment:write'
  | 'apikey:manage';

const RANK: Record<Role, number> = { VIEWER: 0, EDITOR: 1, OWNER: 2 };

/**
 * Viewers read. Editors create and describe flags, and change anything that only reaches unprotected
 * environments. Anything that changes what a protected environment (production) serves needs an owner:
 * its flag settings and API keys, archiving a flag that is on there or exposing it to client keys,
 * and editing a segment its rules use. `scope.protected` says whether the change reaches one.
 */
export function can(role: Role, action: Action, scope?: { protected: boolean }): boolean {
  const rank = RANK[role];
  switch (action) {
    case 'read':
      return true;
    case 'flag:create':
    case 'flag:update':
      return rank >= RANK.EDITOR;
    case 'flag:archive':
    case 'flag:environment:update':
    case 'segment:write':
    case 'apikey:manage':
      return scope?.protected ? rank >= RANK.OWNER : rank >= RANK.EDITOR;
  }
}
