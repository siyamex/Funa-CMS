import { z } from 'zod'
import { astDocSchema } from './ast'

export const revisionKinds = ['snapshot', 'diff'] as const
export type RevisionKind = (typeof revisionKinds)[number]

/** RFC 6902 JSON Patch path: empty for the whole document, otherwise `/segment/segment`. */
const jsonPointer = z.string().regex(/^(?:\/(?:[^~/]|~0|~1)*)*$/, 'Invalid JSON pointer')

export const jsonPatchOperationSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), path: jsonPointer, value: z.unknown() }),
  z.strictObject({ op: z.literal('remove'), path: jsonPointer }),
  z.strictObject({ op: z.literal('replace'), path: jsonPointer, value: z.unknown() }),
  z.strictObject({ op: z.literal('move'), from: jsonPointer, path: jsonPointer }),
  z.strictObject({ op: z.literal('copy'), from: jsonPointer, path: jsonPointer }),
  z.strictObject({ op: z.literal('test'), path: jsonPointer, value: z.unknown() }),
])
export type JsonPatchOperation = z.infer<typeof jsonPatchOperationSchema>

export const jsonPatchSchema = z.array(jsonPatchOperationSchema)
export type JsonPatch = z.infer<typeof jsonPatchSchema>

/**
 * Every Nth revision of a post is a full snapshot and the ones between are JSON Patches against the
 * previous version. Rollback replays patches from the nearest earlier snapshot, so the cost is
 * bounded by this number.
 */
export const REVISION_SNAPSHOT_INTERVAL = 20

const revisionFields = {
  version: z.number().int().positive(),
  title: z.string().max(500),
  excerpt: z.string().max(5000).nullable(),
  message: z.string().max(500).nullable().default(null),
}

/** A revision holds exactly one of a full AST or a patch. The database CHECK enforces the same. */
export const revisionInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...revisionFields, kind: z.literal('snapshot'), contentAst: astDocSchema }),
  z.strictObject({ ...revisionFields, kind: z.literal('diff'), contentPatch: jsonPatchSchema }),
])
export type RevisionInput = z.output<typeof revisionInputSchema>
