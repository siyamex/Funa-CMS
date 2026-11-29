import type { Taxonomy, Term } from '@funa-cms/db'
import {
  atomicWrite,
  type CommonQueries,
  commonQueries,
  constraintViolation,
} from '@funa-cms/db/common'
import {
  type Actor,
  can,
  slugify,
  type TaxonomyInput,
  type TaxonomyUpdateInput,
  type TermCreateInput,
  type TermUpdateInput,
} from '@funa-cms/shared'
import { and, asc, eq, gt, inArray, isNotNull } from 'drizzle-orm'
import { bumpTags, cacheTags, invalidate, postTags } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'

const BUILT_IN_TAXONOMIES = new Set(['category', 'tag'])
const MAX_TERM_DEPTH = 32

const invalid = (code: string, message: string) => new ApiError(400, code, message)
const forbidden = () => new ApiError(403, 'forbidden', 'You do not have permission to do this')
const taxonomyNotFound = () => new ApiError(404, 'taxonomy_not_found', 'Taxonomy not found')
const termNotFound = () => new ApiError(404, 'term_not_found', 'Term not found')

function asWriteError(error: unknown, message: string): unknown {
  const violation = constraintViolation(error)
  if (violation?.kind === 'unique') return new ApiError(409, 'slug_taken', message)
  if (violation?.kind === 'foreign_key') {
    return new ApiError(409, 'reference_gone', 'Something this refers to no longer exists')
  }
  return error
}

async function findTaxonomy({ db, schema }: CommonQueries, slug: string): Promise<Taxonomy> {
  const [taxonomy] = await db
    .select()
    .from(schema.taxonomies)
    .where(eq(schema.taxonomies.slug, slug))
  if (!taxonomy) throw taxonomyNotFound()
  return taxonomy
}

/** Built-in and plugin taxonomies, which something expects to find, so they can't be deleted. */
export const isProtectedTaxonomy = (runtime: Runtime, slug: string) =>
  BUILT_IN_TAXONOMIES.has(slug) ||
  runtime.content.listTaxonomies().some((item) => item.slug === slug)

const withProtection = (runtime: Runtime, taxonomy: Taxonomy) => ({
  ...taxonomy,
  protected: isProtectedTaxonomy(runtime, taxonomy.slug),
})

export async function listTaxonomies(runtime: Runtime) {
  const { db, schema } = commonQueries(runtime.handle)
  const rows = await db.select().from(schema.taxonomies).orderBy(asc(schema.taxonomies.slug))
  return rows.map((taxonomy) => withProtection(runtime, taxonomy))
}

export const getTaxonomy = async (runtime: Runtime, slug: string) =>
  withProtection(runtime, await findTaxonomy(commonQueries(runtime.handle), slug))

export async function createTaxonomy(runtime: Runtime, input: TaxonomyInput): Promise<Taxonomy> {
  const { db, schema } = commonQueries(runtime.handle)
  try {
    const [taxonomy] = await db.insert(schema.taxonomies).values(input).returning()
    if (!taxonomy) throw new Error('The taxonomy was not saved')
    await invalidate(runtime.handle, [cacheTags.terms])
    return taxonomy
  } catch (error) {
    throw asWriteError(error, 'A taxonomy with this slug already exists')
  }
}

export async function updateTaxonomy(
  runtime: Runtime,
  slug: string,
  input: TaxonomyUpdateInput,
): Promise<Taxonomy> {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const taxonomy = await findTaxonomy(queries, slug)

  if (input.hierarchical === false && taxonomy.hierarchical) {
    const [nested] = await db
      .select({ id: schema.terms.id })
      .from(schema.terms)
      .where(and(eq(schema.terms.taxonomyId, taxonomy.id), isNotNull(schema.terms.parentId)))
      .limit(1)
    if (nested) {
      throw new ApiError(
        409,
        'taxonomy_has_nested_terms',
        'Move nested terms to the top level before making this taxonomy flat',
      )
    }
  }

  const changes = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<Taxonomy>
  if (Object.keys(changes).length === 0) return taxonomy
  const [updated] = await db
    .update(schema.taxonomies)
    .set(changes)
    .where(eq(schema.taxonomies.id, taxonomy.id))
    .returning()
  if (!updated) throw taxonomyNotFound()
  await invalidate(runtime.handle, [cacheTags.terms])
  return updated
}

/** Core and plugin taxonomies can't go, since something would just expect them and find nothing. */
export async function deleteTaxonomy(runtime: Runtime, slug: string): Promise<void> {
  const queries = commonQueries(runtime.handle)
  const taxonomy = await findTaxonomy(queries, slug)
  if (isProtectedTaxonomy(runtime, slug)) {
    throw new ApiError(409, 'taxonomy_protected', 'This taxonomy is required and cannot be deleted')
  }
  const { schema } = queries
  await atomicWrite(runtime.handle, (db) => [
    db.delete(schema.taxonomies).where(eq(schema.taxonomies.id, taxonomy.id)),
    bumpTags(db, schema, [cacheTags.terms]),
  ])
}

export async function listTerms(
  runtime: Runtime,
  taxonomySlug: string,
  options: { parentId?: string | undefined; limit: number; after?: string | undefined },
) {
  const queries = commonQueries(runtime.handle)
  const taxonomy = await findTaxonomy(queries, taxonomySlug)
  const { db, schema } = queries
  const { terms } = schema
  const rows = await db
    .select()
    .from(terms)
    .where(
      and(
        eq(terms.taxonomyId, taxonomy.id),
        options.parentId ? eq(terms.parentId, options.parentId) : undefined,
        options.after ? gt(terms.slug, options.after) : undefined,
      ),
    )
    .orderBy(asc(terms.slug))
    .limit(options.limit + 1)
  const items = rows.slice(0, options.limit)
  return {
    items,
    nextAfter: rows.length > options.limit ? (items.at(-1)?.slug ?? null) : null,
  }
}

async function findTerm({ db, schema }: CommonQueries, id: string): Promise<Term> {
  const [term] = await db.select().from(schema.terms).where(eq(schema.terms.id, id))
  if (!term) throw termNotFound()
  return term
}

export const getTerm = (runtime: Runtime, id: string): Promise<Term> =>
  findTerm(commonQueries(runtime.handle), id)

async function checkTermParent(
  { db, schema }: CommonQueries,
  taxonomy: Taxonomy,
  termId: string | null,
  parentId: string | null,
): Promise<void> {
  if (!parentId) return
  if (!taxonomy.hierarchical) {
    throw invalid('not_hierarchical', `Terms in "${taxonomy.slug}" cannot have a parent`)
  }
  // The database only catches a term being its own direct parent. A longer loop is found here.
  let currentId: string | null = parentId
  for (let depth = 0; currentId; depth += 1) {
    if (currentId === termId) throw invalid('parent_cycle', 'A term cannot be its own ancestor')
    if (depth >= MAX_TERM_DEPTH) throw invalid('parent_too_deep', 'Terms are nested too deeply')
    const [ancestor]: { taxonomyId: string; parentId: string | null }[] = await db
      .select({ taxonomyId: schema.terms.taxonomyId, parentId: schema.terms.parentId })
      .from(schema.terms)
      .where(eq(schema.terms.id, currentId))
    if (!ancestor || ancestor.taxonomyId !== taxonomy.id) {
      throw invalid('parent_not_found', 'The parent term does not exist in this taxonomy')
    }
    currentId = ancestor.parentId
  }
}

/**
 * Anyone who can tag a post may add a new tag while writing. Nested taxonomies are
 * structure, such as a site's categories, so changing those takes `taxonomy.manage`.
 */
export async function createTerm(
  runtime: Runtime,
  actor: Actor,
  taxonomySlug: string,
  input: TermCreateInput,
): Promise<Term> {
  const queries = commonQueries(runtime.handle)
  const taxonomy = await findTaxonomy(queries, taxonomySlug)
  const needed = taxonomy.hierarchical ? 'taxonomy.manage' : 'taxonomy.assign'
  if (!can(actor.role, needed)) throw forbidden()

  const slug = input.slug ?? slugify(input.name)
  if (!slug)
    throw invalid('slug_required', 'This name has no usable characters, so give a slug too')
  await checkTermParent(queries, taxonomy, null, input.parentId)

  const { db, schema } = queries
  try {
    const [term] = await db
      .insert(schema.terms)
      .values({
        taxonomyId: taxonomy.id,
        parentId: input.parentId,
        slug,
        name: input.name,
        description: input.description,
        meta: input.meta,
      })
      .returning()
    if (!term) throw new Error('The term was not saved')
    await invalidate(runtime.handle, [cacheTags.terms])
    return term
  } catch (error) {
    throw asWriteError(error, 'A term with this slug already exists')
  }
}

export async function updateTerm(
  runtime: Runtime,
  id: string,
  input: TermUpdateInput,
): Promise<Term> {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const term = await findTerm(queries, id)
  if (input.parentId !== undefined) {
    const [taxonomy] = await db
      .select()
      .from(schema.taxonomies)
      .where(eq(schema.taxonomies.id, term.taxonomyId))
    if (!taxonomy) throw taxonomyNotFound()
    await checkTermParent(queries, taxonomy, id, input.parentId)
  }

  const changes = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<Term>
  if (Object.keys(changes).length === 0) return term
  try {
    const [updated] = await db
      .update(schema.terms)
      .set(changes)
      .where(eq(schema.terms.id, id))
      .returning()
    if (!updated) throw termNotFound()
    await invalidate(runtime.handle, [cacheTags.terms])
    return updated
  } catch (error) {
    throw asWriteError(error, 'A term with this slug already exists')
  }
}

/**
 * Posts simply lose the term. Children move up to the deleted term's parent, so deleting "Europe" keeps
 * "France" under "World" rather than pushing it to the top level.
 */
export async function deleteTerm(runtime: Runtime, id: string): Promise<void> {
  const queries = commonQueries(runtime.handle)
  const term = await findTerm(queries, id)
  const { schema } = queries
  await atomicWrite(runtime.handle, (db) => [
    db.update(schema.terms).set({ parentId: term.parentId }).where(eq(schema.terms.parentId, id)),
    db.delete(schema.terms).where(eq(schema.terms.id, id)),
    bumpTags(db, schema, [cacheTags.terms]),
  ])
}

export async function termsOfPost({ db, schema }: CommonQueries, postId: string) {
  const { terms, taxonomies, termRelationships } = schema
  return db
    .select({
      id: terms.id,
      slug: terms.slug,
      name: terms.name,
      parentId: terms.parentId,
      taxonomy: taxonomies.slug,
    })
    .from(termRelationships)
    .innerJoin(terms, eq(termRelationships.termId, terms.id))
    .innerJoin(taxonomies, eq(terms.taxonomyId, taxonomies.id))
    .where(eq(termRelationships.postId, postId))
    .orderBy(asc(taxonomies.slug), asc(termRelationships.sortOrder))
}

/**
 * Replaces all of a post's terms. It takes no version number because terms aren't part of a post's
 * history, and the last request simply wins. The list order is kept, for themes that show tags in the
 * order the author chose.
 */
export async function replacePostTerms(
  runtime: Runtime,
  post: { id: string; type: string; slug: string; status: string },
  termIds: readonly string[],
) {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const { terms, taxonomies, termRelationships } = schema

  const found =
    termIds.length === 0
      ? []
      : await db
          .select({ id: terms.id, postTypes: taxonomies.postTypes, taxonomy: taxonomies.slug })
          .from(terms)
          .innerJoin(taxonomies, eq(terms.taxonomyId, taxonomies.id))
          .where(inArray(terms.id, [...termIds]))
  const byId = new Map(found.map((term) => [term.id, term]))
  for (const id of termIds) {
    const term = byId.get(id)
    if (!term) throw invalid('term_not_found', `Term ${id} does not exist`)
    if (!term.postTypes.includes(post.type)) {
      throw invalid(
        'term_not_allowed',
        `Posts of type "${post.type}" cannot use the taxonomy "${term.taxonomy}"`,
      )
    }
  }

  try {
    await atomicWrite(runtime.handle, (tx) => [
      tx.delete(termRelationships).where(eq(termRelationships.postId, post.id)),
      ...termIds.map((termId, sortOrder) =>
        tx.insert(termRelationships).values({ postId: post.id, termId, sortOrder }),
      ),
      // Term-filtered lists and the post's own terms show this, once it's public.
      ...(post.status === 'published' ? [bumpTags(tx, schema, postTags(post))] : []),
    ])
  } catch (error) {
    throw asWriteError(error, 'This post’s terms were changed at the same moment. Try again.')
  }
  return termsOfPost(queries, post.id)
}
