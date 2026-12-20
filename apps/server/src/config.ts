import { z } from 'zod';

const schema = z
  .object({
    DATABASE_URL: z.string().min(1),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
    SESSION_SECURE_COOKIE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    DASHBOARD_DIR: z.string().optional(),
    /**
     * Whose X-Forwarded-For to believe. `false` (default) uses the socket address; set the proxy's
     * address or CIDR (comma-separated), or a hop count, when running behind a load balancer.
     * `true` trusts any client and lets it pick its own IP: only for a proxy that overwrites the header.
     */
    TRUST_PROXY: z
      .string()
      .default('false')
      .transform((value): boolean | number | string[] => {
        if (value === 'true' || value === 'false') return value === 'true';
        if (/^\d+$/.test(value)) return Number(value);
        return value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean);
      }),
    SDK_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(3000),
    LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),
    LOGIN_MAX_FAILURES: z.coerce.number().int().positive().default(10),
    LOGIN_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
    SEED_DEMO: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .superRefine((config, context) => {
    if (config.SEED_DEMO && config.SESSION_SECURE_COOKIE) {
      context.addIssue({
        code: 'custom',
        path: ['SEED_DEMO'],
        message:
          'SEED_DEMO creates accounts with a published password and is for local plain-HTTP use only; it requires SESSION_SECURE_COOKIE=false',
      });
    }
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
