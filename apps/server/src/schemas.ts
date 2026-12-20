import { BUCKETS } from '@switchyard/evaluator';
import { z } from 'zod';

const json: z.ZodType = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(json), z.record(z.string(), json)]),
);

export const keySchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-_.]*$/, 'lowercase letters, digits, "-", "_" and "." only');

export const variationSchema = z.object({ key: keySchema, name: z.string().max(80).default(''), value: json });

const attributeClause = z.object({
  attribute: z.string().min(1).max(64),
  op: z.enum(['in', 'notIn', 'contains', 'startsWith', 'endsWith', 'lt', 'lte', 'gt', 'gte']),
  values: z
    .array(z.union([z.string().max(256), z.number(), z.boolean()]))
    .min(1)
    .max(1000),
});
const segmentClause = z.object({ segment: keySchema, negate: z.boolean().optional() });

export const serveSchema = z.union([
  z.object({ variation: keySchema }),
  z.object({
    rollout: z
      .array(z.object({ variation: keySchema, weight: z.number().int().min(0).max(BUCKETS) }))
      .min(1)
      .refine((entries) => entries.reduce((sum, entry) => sum + entry.weight, 0) === BUCKETS, {
        error: `rollout weights must add up to ${String(BUCKETS)} (100 %)`,
      }),
    bucketBy: z.string().min(1).max(64).optional(),
  }),
]);

export const ruleSchema = z.object({
  id: z.string().min(1).max(64),
  description: z.string().max(200).optional(),
  clauses: z
    .array(z.union([attributeClause, segmentClause]))
    .min(1)
    .max(20),
  serve: serveSchema,
});

export const targetSchema = z.object({ variation: keySchema, values: z.array(z.string().min(1).max(256)).max(10_000) });

export const flagEnvironmentPatch = z.object({
  version: z.number().int().positive(),
  enabled: z.boolean().optional(),
  offVariation: keySchema.optional(),
  targets: z.array(targetSchema).max(50).optional(),
  rules: z.array(ruleSchema).max(100).optional(),
  fallthrough: serveSchema.optional(),
});

export const createFlagSchema = z.object({
  key: keySchema,
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(''),
  variations: z.array(variationSchema).min(2).max(20),
  clientSide: z.boolean().default(false),
  offVariation: keySchema,
  onVariation: keySchema,
});

export const updateFlagSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  archived: z.boolean().optional(),
  clientSide: z.boolean().optional(),
});

const segmentFields = {
  name: z.string().min(1).max(120),
  description: z.string().max(1000),
  included: z.array(z.string().min(1).max(256)).max(10_000),
  excluded: z.array(z.string().min(1).max(256)).max(10_000),
  rules: z.array(z.object({ clauses: z.array(attributeClause).min(1).max(20) })).max(50),
};

export const segmentSchema = z.object({
  key: keySchema,
  name: segmentFields.name,
  description: segmentFields.description.default(''),
  included: segmentFields.included.default([]),
  excluded: segmentFields.excluded.default([]),
  rules: segmentFields.rules.default([]),
});

/** No defaults here: a field left out of a patch must keep its value, not reset to empty. */
export const segmentPatch = z.object(segmentFields).partial().extend({ version: z.number().int().positive() });

export const contextSchema = z
  .object({ key: z.string().min(1).max(256) })
  .catchall(
    z.union([
      z.string().max(1024),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string().max(256), z.number()])).max(100),
    ]),
  );

export type FlagEnvironmentPatch = z.infer<typeof flagEnvironmentPatch>;
