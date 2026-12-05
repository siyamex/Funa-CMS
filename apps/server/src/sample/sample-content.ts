import { commonQueries } from '@funa-cms/db/common'
import {
  type AstMark,
  type AstNode,
  type NavItem,
  newId,
  type SettingsValue,
  settingsDefaults,
  settingsSchemas,
  slugify,
} from '@funa-cms/shared'
import { and, eq, inArray, notInArray } from 'drizzle-orm'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { createPost, deletePost, type SaveContext } from '../services/posts'
import { updateSetting } from '../services/settings'
import { createTerm, deleteTerm, replacePostTerms } from '../services/taxonomies'
import { type SampleBlock, sampleArticles, sampleCategories, samplePages } from './articles'

/**
 * A demo site in one click, and gone again in another: real articles in a handful of categories, a few
 * pages, and menus for them, so a theme can be judged with content in it. What it adds is noted in an
 * internal setting, so removing it takes away exactly that and nothing a person made.
 */

const STATE_KEY = 'system.sample-content'
const MENU_LOCATIONS = ['primary', 'footer'] as const

interface SampleState {
  /** Everything created, in the order it was, so it's removed children first. */
  postIds: string[]
  /** Categories and tags created for it. Ones the site already had are reused, and kept. */
  termIds: string[]
  /** The menus it filled, as it filled them, to empty again only if nobody has changed them since. */
  menus: Partial<Record<(typeof MENU_LOCATIONS)[number], NavItem[]>>
  addedAt: string
}

const isState = (value: unknown): value is SampleState =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as SampleState).postIds) &&
  Array.isArray((value as SampleState).termIds) &&
  typeof (value as SampleState).menus === 'object'

// ---- Words into a document --------------------------------------------------------------------

/** `**bold**` and `*italic*` inside a line, as text nodes with marks. */
function inline(text: string): AstNode[] {
  const nodes: AstNode[] = []
  const pattern = /\*\*(.+?)\*\*|\*(.+?)\*/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0
    if (at > last) nodes.push({ type: 'text', text: text.slice(last, at) })
    const bold = match[1] !== undefined
    const marks: AstMark[] = [{ type: bold ? 'bold' : 'italic' }]
    nodes.push({ type: 'text', text: (bold ? match[1] : match[2]) ?? '', marks })
    last = at + match[0].length
  }
  if (last < text.length) nodes.push({ type: 'text', text: text.slice(last) })
  return nodes
}

const paragraph = (text: string): AstNode => ({ type: 'paragraph', content: inline(text) })

/** The shorthand the sample is written in, as the document the editor and renderer use. */
export function toDoc(blocks: readonly SampleBlock[]): AstNode {
  return {
    type: 'doc',
    content: blocks.map((block): AstNode => {
      if (typeof block === 'string') return paragraph(block)
      const [kind, value] = block
      switch (kind) {
        case 'h2':
        case 'h3':
          return {
            type: 'heading',
            attrs: { level: kind === 'h2' ? 2 : 3 },
            content: inline(value),
          }
        case 'quote':
          return { type: 'blockquote', content: [paragraph(value)] }
        default:
          return {
            type: kind === 'ul' ? 'bulletList' : 'orderedList',
            content: value.map((item) => ({ type: 'listItem', content: [paragraph(item)] })),
          }
      }
    }),
  }
}

// ---- State --------------------------------------------------------------------------------------

async function readState(runtime: Runtime): Promise<SampleState | null> {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, STATE_KEY))
  return isState(row?.value) ? row.value : null
}

async function writeState(runtime: Runtime, value: SampleState | null): Promise<void> {
  const { db, schema } = commonQueries(runtime.handle)
  if (value === null) {
    await db.delete(schema.settings).where(eq(schema.settings.key, STATE_KEY))
    return
  }
  await db
    .insert(schema.settings)
    .values({ key: STATE_KEY, value, autoload: false })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } })
}

async function readMenus(runtime: Runtime): Promise<SettingsValue<'nav.menus'>> {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'nav.menus'))
  const parsed = settingsSchemas['nav.menus'].safeParse(row?.value)
  return parsed.success ? parsed.data : settingsDefaults['nav.menus']
}

/** Whether the sample's posts are on the site, and how many of each kind are left. */
export async function sampleContentStatus(runtime: Runtime) {
  const state = await readState(runtime)
  if (!state || state.postIds.length === 0)
    return { added: false, posts: 0, pages: 0, addedAt: null }
  const { db, schema } = commonQueries(runtime.handle)
  const rows = await db
    .select({ type: schema.posts.type })
    .from(schema.posts)
    .where(inArray(schema.posts.id, state.postIds))
  return {
    added: rows.length > 0,
    posts: rows.filter((row) => row.type === 'post').length,
    pages: rows.filter((row) => row.type === 'page').length,
    addedAt: state.addedAt,
  }
}

// ---- Adding -------------------------------------------------------------------------------------

/** A term the site already has, by its slug, or one made for the sample. */
async function termFor(
  context: SaveContext & { actor: NonNullable<SaveContext['actor']> },
  taxonomy: 'category' | 'tag',
  input: { name: string; slug: string; description?: string },
  created: string[],
): Promise<string> {
  const { db, schema } = commonQueries(context.runtime.handle)
  const [existing] = await db
    .select({ id: schema.terms.id })
    .from(schema.terms)
    .innerJoin(schema.taxonomies, eq(schema.taxonomies.id, schema.terms.taxonomyId))
    .where(and(eq(schema.taxonomies.slug, taxonomy), eq(schema.terms.slug, input.slug)))
  if (existing) return existing.id
  const term = await createTerm(context.runtime, context.actor, taxonomy, {
    name: input.name,
    slug: input.slug,
    description: input.description ?? null,
    parentId: null,
    meta: {},
  })
  created.push(term.id)
  return term.id
}

/** A post at its own slug, or the next free one when the site already uses that address. */
async function createAtFreeSlug(
  context: SaveContext,
  input: Parameters<typeof createPost>[1],
): Promise<Awaited<ReturnType<typeof createPost>>> {
  for (let attempt = 1; ; attempt++) {
    const slug = attempt === 1 ? input.slug : `${input.slug}-${attempt}`
    try {
      return await createPost(context, { ...input, slug })
    } catch (error) {
      const taken =
        error instanceof ApiError && (error.code === 'slug_taken' || error.code === 'slug_reserved')
      if (!taken || attempt >= 20) throw error
    }
  }
}

const daysAgo = (days: number) => {
  const at = new Date()
  at.setUTCDate(at.getUTCDate() - days)
  at.setUTCHours(9, 0, 0, 0)
  // Today's nine o'clock may not have come yet; a post can't be published in the future.
  return at.getTime() > Date.now() ? new Date(Date.now() - 60_000) : at
}

const item = (label: string, target: NavItem['target'], children: NavItem[] = []): NavItem => ({
  id: newId(),
  label,
  target,
  openInNewTab: false,
  children,
})

/**
 * Adds the sample: categories and tags, published articles and pages, and the main and footer menus
 * where the site has none yet. If any of it fails, what was made is taken away again.
 */
export async function addSampleContent(context: SaveContext) {
  const { runtime, actor } = context
  if (!actor) throw new ApiError(403, 'forbidden', 'Sign in to add sample content')
  const signed = { ...context, actor }
  if ((await sampleContentStatus(runtime)).added) {
    throw new ApiError(409, 'sample_already_added', 'The sample content is on the site already')
  }
  const postIds: string[] = []
  const termIds: string[] = []
  try {
    const categoryIds = new Map<string, string>()
    for (const category of sampleCategories) {
      categoryIds.set(category.slug, await termFor(signed, 'category', category, termIds))
    }
    const tagIds = new Map<string, string>()
    for (const name of new Set(sampleArticles.flatMap((article) => article.tags))) {
      tagIds.set(name, await termFor(signed, 'tag', { name, slug: slugify(name) }, termIds))
    }

    // Oldest first, so each one's neighbours are in place by the time it's shown.
    const articles = [...sampleArticles].sort((a, b) => b.daysAgo - a.daysAgo)
    for (const article of articles) {
      const post = await createAtFreeSlug(context, {
        type: 'post',
        slug: article.slug,
        title: article.title,
        excerpt: article.excerpt,
        contentAst: toDoc(article.body),
        status: 'published',
        publishedAt: daysAgo(article.daysAgo),
      } as Parameters<typeof createPost>[1])
      postIds.push(post.id)
      await replacePostTerms(runtime, post, [
        categoryIds.get(article.category) as string,
        ...article.tags.map((tag) => tagIds.get(tag) as string),
      ])
    }

    const pageIds = new Map<string, string>()
    for (const page of samplePages) {
      const created = await createAtFreeSlug(context, {
        type: 'page',
        slug: page.slug,
        title: page.title,
        contentAst: toDoc(page.body),
        status: 'published',
        publishedAt: daysAgo(40),
        ...(page.parent ? { parentId: pageIds.get(page.parent) ?? null } : {}),
      } as Parameters<typeof createPost>[1])
      postIds.push(created.id)
      pageIds.set(page.slug, created.id)
    }

    // Only menus the site hasn't set up are filled: a menu someone made is theirs.
    const menus = await readMenus(runtime)
    const page = (slug: string) => ({ kind: 'post' as const, postId: pageIds.get(slug) as string })
    const filled: SampleState['menus'] = {}
    const wanted: Record<(typeof MENU_LOCATIONS)[number], NavItem[]> = {
      primary: [
        item('Home', { kind: 'url', url: '/' }),
        item(
          'Topics',
          { kind: 'url', url: `/category/${sampleCategories[0]?.slug ?? 'design'}` },
          sampleCategories.map((category) =>
            item(category.name, { kind: 'url', url: `/category/${category.slug}` }),
          ),
        ),
        item('About', page('about'), [item('Our team', page('team'))]),
        item('Services', page('services')),
        item('Contact', page('contact')),
      ],
      footer: [
        item('About', page('about')),
        item('Services', page('services')),
        item('Contact', page('contact')),
        item('Search', { kind: 'url', url: '/search' }),
      ],
    }
    for (const location of MENU_LOCATIONS) {
      if ((menus[location] ?? []).length === 0) filled[location] = wanted[location]
    }
    if (Object.keys(filled).length > 0) {
      await updateSetting(signed, 'nav.menus', { ...menus, ...filled })
    }

    await writeState(runtime, {
      postIds,
      termIds,
      menus: filled,
      addedAt: new Date().toISOString(),
    })
    return {
      posts: sampleArticles.length,
      pages: samplePages.length,
      categories: sampleCategories.length,
      menus: Object.keys(filled),
    }
  } catch (error) {
    await takeAway(context, postIds, termIds)
    throw error
  }
}

// ---- Removing -----------------------------------------------------------------------------------

/**
 * Deletes posts and terms the sample made. Children go before their parents, and a term someone has
 * since given one of their own posts stays. Anything already gone is skipped.
 */
async function takeAway(
  context: SaveContext,
  postIds: readonly string[],
  termIds: readonly string[],
) {
  const { runtime } = context
  const { db, schema } = commonQueries(runtime.handle)
  for (const id of [...postIds].reverse()) {
    try {
      await deletePost(context, id)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  }
  if (termIds.length === 0) return
  const inUse = await db
    .select({ termId: schema.termRelationships.termId })
    .from(schema.termRelationships)
    .where(
      and(
        inArray(schema.termRelationships.termId, [...termIds]),
        postIds.length > 0 ? notInArray(schema.termRelationships.postId, [...postIds]) : undefined,
      ),
    )
  const kept = new Set(inUse.map((row: { termId: string }) => row.termId))
  for (const id of termIds) {
    if (kept.has(id)) continue
    try {
      await deleteTerm(runtime, id)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  }
}

/** A value as text with every object's keys in order, since Postgres keeps JSON keys in its own order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, each]) => each !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

const sameMenu = (a: unknown, b: unknown) => canonical(a) === canonical(b)

/** Takes away everything the sample added, and empties the menus it filled if they're as it left them. */
export async function removeSampleContent(context: SaveContext) {
  const { runtime, actor } = context
  if (!actor) throw new ApiError(403, 'forbidden', 'Sign in to remove sample content')
  const state = await readState(runtime)
  if (!state) throw new ApiError(404, 'no_sample_content', 'There is no sample content to remove')
  const status = await sampleContentStatus(runtime)
  await takeAway(context, state.postIds, state.termIds)

  const menus = await readMenus(runtime)
  const emptied: string[] = []
  const next = { ...menus }
  for (const location of MENU_LOCATIONS) {
    const filled = state.menus[location]
    if (filled && sameMenu(menus[location], filled)) {
      next[location] = []
      emptied.push(location)
    }
  }
  if (emptied.length > 0) await updateSetting({ ...context, actor }, 'nav.menus', next)
  await writeState(runtime, null)
  return { posts: status.posts, pages: status.pages, menus: emptied }
}
