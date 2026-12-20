import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { HttpError } from './errors.js';
import { keySchema } from './schemas.js';
import { createEnvironment, createUser } from './services/setup.js';

const USAGE = `Usage:
  switchyard-admin create-user --email <email> --name <name> --role owner|editor|viewer
      Reads the password from SWITCHYARD_PASSWORD, or from the first line of standard input.
  switchyard-admin create-environment --key <key> --name <name> [--protected]

Uses DATABASE_URL, like the server.`;

async function readPassword(): Promise<string> {
  const fromEnv = process.env['SWITCHYARD_PASSWORD'];
  if (fromEnv) return fromEnv;
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    lines.close();
    return line;
  }
  return '';
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string' },
      key: { type: 'string' },
      protected: { type: 'boolean', default: false },
    },
  });
  const [command] = positionals;
  if (command !== 'create-user' && command !== 'create-environment') {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }

  const db = createDb(loadConfig().DATABASE_URL);
  try {
    if (command === 'create-user') {
      const role = values.role?.toUpperCase();
      if (!values.email || !values.name || (role !== 'OWNER' && role !== 'EDITOR' && role !== 'VIEWER')) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      const user = await createUser(db, {
        email: values.email,
        name: values.name,
        role,
        password: await readPassword(),
      });
      process.stdout.write(`Created ${user.role.toLowerCase()} ${user.email}\n`);
    } else {
      const key = keySchema.safeParse(values.key);
      if (!key.success || !values.name) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      const environment = await createEnvironment(db, {
        key: key.data,
        name: values.name,
        protected: values.protected,
      });
      process.stdout.write(`Created environment ${environment.key}${environment.protected ? ' (protected)' : ''}\n`);
    }
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof HttpError ? error.message : String(error)}\n`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

process.exitCode = await main(process.argv.slice(2));
