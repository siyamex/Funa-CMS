import { z } from 'zod'

/**
 * The ProseMirror/TipTap JSON document model. This is the only form of post content that is stored
 * as a source of truth. HTML is always derived from it on the server.
 */
export interface AstMark {
  type: string
  attrs?: Record<string, unknown> | undefined
}

export interface AstNode {
  type: string
  attrs?: Record<string, unknown> | undefined
  marks?: AstMark[] | undefined
  content?: AstNode[] | undefined
  text?: string | undefined
}

export interface AstDoc {
  type: 'doc'
  attrs?: Record<string, unknown> | undefined
  content: AstNode[]
}

export const MAX_AST_DEPTH = 64
export const MAX_AST_NODES = 100_000

const astTypeName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_:-]*$/, 'Invalid node or mark type')

const astAttrs = z.record(z.string(), z.unknown())

const astMarkSchema: z.ZodType<AstMark> = z.strictObject({
  type: astTypeName,
  attrs: astAttrs.optional(),
})

const astNodeSchema: z.ZodType<AstNode> = z
  .strictObject({
    type: astTypeName,
    attrs: astAttrs.optional(),
    marks: z.array(astMarkSchema).optional(),
    content: z.array(z.lazy(() => astNodeSchema)).optional(),
    text: z.string().optional(),
  })
  .superRefine((node, ctx) => {
    if (node.type === 'text') {
      // ProseMirror throws on empty text nodes when it loads a document.
      if (!node.text) ctx.addIssue({ code: 'custom', message: 'Text nodes need non-empty text' })
      if (node.content) ctx.addIssue({ code: 'custom', message: 'Text nodes cannot have content' })
    } else if (node.text !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'Only text nodes can carry text' })
    }
  })

/**
 * Walks the raw input iteratively before the recursive schema sees it. A deeply nested payload
 * would otherwise overflow the stack inside the validator, or later when the document is cloned or
 * diffed, and crash the request with a RangeError rather than producing a clean validation error.
 * It covers everything, because `attrs` and marks can hold arbitrary JSON.
 */
function checkAstBounds(input: unknown): string | null {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: input, depth: 1 }]
  let nodes = 0
  while (stack.length > 0) {
    const entry = stack.pop()
    if (!entry) break
    const { value, depth } = entry
    if (typeof value === 'string' && value.includes('\0')) {
      return 'Document contains a null character'
    }
    if (typeof value !== 'object' || value === null) continue
    nodes += 1
    if (nodes > MAX_AST_NODES) return `Document exceeds ${MAX_AST_NODES} nodes`
    if (depth > MAX_AST_DEPTH) return `Document exceeds a depth of ${MAX_AST_DEPTH}`
    if (Array.isArray(value)) {
      for (const item of value) stack.push({ value: item, depth: depth + 1 })
      continue
    }
    for (const [key, child] of Object.entries(value)) {
      // A `content` array isn't a level of its own, so the limit counts nested nodes.
      if (key === 'content' && Array.isArray(child)) {
        for (const item of child) stack.push({ value: item, depth: depth + 1 })
      } else {
        stack.push({ value: child, depth: depth + 1 })
      }
    }
  }
  return null
}

export const astDocSchema: z.ZodType<AstDoc> = z
  .unknown()
  .superRefine((input, ctx) => {
    const problem = checkAstBounds(input)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .pipe(
    z.strictObject({
      type: z.literal('doc'),
      attrs: astAttrs.optional(),
      content: z.array(astNodeSchema),
    }),
  ) as unknown as z.ZodType<AstDoc>

export const emptyAstDoc = (): AstDoc => ({ type: 'doc', content: [] })

/**
 * A plugin's own block, named for the plugin and the block, such as `acme:pricing`. The renderer draws
 * one through the plugin that registered it, and keeps it, unchanged, while that plugin is off.
 */
export const PLUGIN_BLOCK_TYPE = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*:[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
export const isPluginBlockType = (type: string): boolean =>
  type.length <= 64 && PLUGIN_BLOCK_TYPE.test(type)
