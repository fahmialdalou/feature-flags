import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export type Db = PrismaClient;

export function createDb(url: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

export { Prisma } from './generated/prisma/client.js';
export type { Role, KeyKind } from './generated/prisma/enums.js';
