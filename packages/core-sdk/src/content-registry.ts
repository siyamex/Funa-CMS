import {
  createPostSchemas,
  identifierSchema,
  isPluginBlockType,
  type PostMeta,
  pageCssSchema,
  postTypeSchema,
  SAVED_SECTION_TYPE,
  SITE_PART_TYPE,
  seoMetaSchema,
  slugSchema,
} from '@funa-cms/shared'
import { z } from 'zod'
import { RegistrationError } from './errors'
import type { SafeHtml } from './html'
import type { StarterDefinition } from './starter'

export const postTypeFeatures = [
  'title',
  'excerpt',
  'featuredImage',
  'revisions',
  'comments',
] as const
export type PostTypeFeature = (typeof postTypeFeatures)[number]

export type MetaShape = Record<string, z.ZodType>

const metaShapeSchema = z.record(
  z.string(),
  z.custom<z.ZodType>((value) => value instanceof z.ZodType, 'Must be a Zod schema'),
)

/** A field of `posts.meta` that lists may sort or date by. */
const metaKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)

const postTypeDefinitionSchema = z.strictObject({
  slug: postTypeSchema,
  labels: z.strictObject({
    singular: z.string().trim().min(1).max(100),
    plural: z.string().trim().min(1).max(100),
  }),
  /** Whether posts of this type get public routes, or exist only in the admin. */
  public: z.boolean().default(true),
  hierarchical: z.boolean().default(false),
  hasArchive: z.boolean().default(true),
  supports: z.array(z.enum(postTypeFeatures)).default(['title', 'revisions']),
  taxonomies: z.array(identifierSchema).default([]),
  /** Fields of `posts.meta`, each validated by its own Zod schema. */
  meta: metaShapeSchema.default({}),
  /**
   * The order of the type's archive, if not newest first: by title, or what's still to come first,
   * going by a date field (and a second one for when it ends).
   */
  archiveOrder: z
    .discriminatedUnion('by', [
      z.strictObject({ by: z.literal('title') }),
      z.strictObject({ by: z.literal('upcoming'), key: metaKey, until: metaKey.optional() }),
    ])
    .optional(),
  /** A date field that lists show in place of the publishing date. */
  listDate: metaKey.optional(),
})
export type PostTypeInput = z.input<typeof postTypeDefinitionSchema>
export type PostTypeDefinition = z.output<typeof postTypeDefinitionSchema>

const alertsSchema = z.strictObject({
  taxonomy: identifierSchema,
  term: slugSchema,
  /** A post stops being news after this long, even if nobody unmarks it. */
  withinHours: z.int().min(1).max(720),
})
export type AlertsDefinition = z.output<typeof alertsSchema>

const taxonomyDefinitionSchema = z.strictObject({
  slug: identifierSchema,
  name: z.string().trim().min(1).max(100),
  hierarchical: z.boolean().default(false),
  postTypes: z.array(postTypeSchema).min(1),
})
export type TaxonomyInput = z.input<typeof taxonomyDefinitionSchema>
export type TaxonomyDefinition = z.output<typeof taxonomyDefinitionSchema>

/** A block a plugin adds to the page builder, drawn on the site by its `render`. */
export interface BlockInput<TSchema extends z.ZodType = z.ZodType> {
  /** Unique within the plugin, such as `pricing`. The block's type is `<plugin>:<name>`. */
  name: string
  /** What the admin calls it. */
  label: string
  /**
   * Checks the block's settings, its `attrs` without `design`, which the page builder's style controls
   * keep and core draws. Settings it refuses are refused when a post is saved, and a block whose
   * settings it refuses later, after the plugin changes, isn't drawn.
   */
  attrs: TSchema
  /**
   * The block's HTML on the site, from settings `attrs` has checked. Use the `html` template, which
   * escapes every value put into it. It runs whenever a post is drawn, so it must not wait on anything.
   */
  render(attrs: z.output<TSchema>): SafeHtml | string
}

export interface BlockDefinition {
  /** `<plugin>:<name>`. */
  type: string
  label: string
  /** The plugin that registered it. */
  plugin: string | null
  attrs: z.ZodType
  render(attrs: unknown): SafeHtml | string
}

/** A block's settings checked: the values its `render` gets, or why they can't be used. */
export type BlockCheck = { ok: true; attrs: unknown } | { ok: false; message: string }

/** What plugins are given. */
export interface ContentApi {
  registerPostType(definition: PostTypeInput): void
  /**
   * Adds fields to `posts.meta` on a post type the caller may not own. Each field must accept a
   * missing value, because existing posts will not have it. The post type may be registered later.
   */
  extendPostMeta(postType: string, fields: MetaShape): void
  registerTaxonomy(definition: TaxonomyInput): void
  /** Adds a block to the page builder, and returns its type, `<plugin>:<name>`. */
  registerBlock<TSchema extends z.ZodType>(definition: BlockInput<TSchema>): string
  /** Offers starter content for a new site. One per plugin, applied only when someone asks. */
  registerStarter(definition: StarterDefinition): void
  /** A meta field whose text, when a post has it, is shown as its author in place of the account. */
  registerByline(postType: string, metaKey: string): void
  /** Marks the posts of one term as breaking news, for themes to show above the page. */
  registerAlerts(definition: AlertsDefinition): void
}

export interface ScopedContent {
  api: ContentApi
  /** Removes everything this scope registered, and refuses any later registration. */
  close(): void
}

export interface ContentRegistry extends ContentApi {
  getPostType(slug: string): PostTypeDefinition | undefined
  listPostTypes(): PostTypeDefinition[]
  listTaxonomies(): TaxonomyDefinition[]
  /**
   * The schema for `posts.meta` on a type. Unknown keys are kept, so data written by a plugin survives
   * while that plugin is disabled. Types with no registration get the base schema, so posts left
   * behind by an uninstalled plugin stay editable.
   */
  metaSchemaFor(postType: string): z.ZodType<PostMeta>
  /** Write schemas for a type, with its meta rules applied. */
  postSchemasFor(postType: string): PostSchemas
  /** Fields attached to a post type that has never been registered, likely a typo or missing plugin. */
  orphanedExtensions(): string[]
  getBlock(type: string): BlockDefinition | undefined
  /** The starters active plugins offer, by plugin. */
  listStarters(): { plugin: string; starter: StarterDefinition }[]
  /** The byline field of each post type that has one. */
  bylineFields(): ReadonlyMap<string, string>
  getAlerts(): AlertsDefinition | undefined
  listBlocks(): BlockDefinition[]
  /** A block's settings, without `design`, checked by the plugin that registered it. */
  checkBlock(type: string, attrs: Record<string, unknown> | undefined): BlockCheck | null
  /**
   * A block's HTML, or null for a block no active plugin draws. Settings it refuses, or a `render`
   * that throws, draw nothing, so one broken block can't take a page down.
   */
  renderBlock(type: string, attrs: Record<string, unknown> | undefined): string | null
  scoped(owner: string): ScopedContent
}

type PostSchemas = ReturnType<typeof createPostSchemas<z.ZodType<PostMeta>>>

const BUILT_IN_POST_TYPES: PostTypeDefinition[] = [
  postTypeDefinitionSchema.parse({
    slug: 'post',
    labels: { singular: 'Post', plural: 'Posts' },
    supports: ['title', 'excerpt', 'featuredImage', 'revisions', 'comments'],
    taxonomies: ['category', 'tag'],
  }),
  postTypeDefinitionSchema.parse({
    slug: 'page',
    labels: { singular: 'Page', plural: 'Pages' },
    hierarchical: true,
    hasArchive: false,
    supports: ['title', 'featuredImage', 'revisions'],
  }),
  // The site's own header and footer, built with the page builder. Never an address of their own:
  // they show on every page instead.
  postTypeDefinitionSchema.parse({
    slug: SITE_PART_TYPE,
    labels: { singular: 'Site part', plural: 'Site parts' },
    public: false,
    hasArchive: false,
    supports: ['title', 'revisions'],
  }),
  // Sections saved to use again, as copies or kept in sync wherever they're used.
  postTypeDefinitionSchema.parse({
    slug: SAVED_SECTION_TYPE,
    labels: { singular: 'Saved section', plural: 'Saved sections' },
    public: false,
    hasArchive: false,
    supports: ['title', 'revisions'],
    meta: { synced: z.boolean().optional() },
  }),
]

const BUILT_IN_TAXONOMIES = new Set(['category', 'tag'])
const RESERVED_META_KEYS = new Set(['seo', 'css'])
const META_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/

function assertMetaKey(postType: string, key: string): void {
  if (!META_KEY_PATTERN.test(key) || key in Object.prototype) {
    throw new RegistrationError(`Invalid meta field "${key}" on post type "${postType}"`)
  }
  if (RESERVED_META_KEYS.has(key)) {
    throw new RegistrationError(`Meta field "${key}" on post type "${postType}" is reserved`)
  }
}

function acceptsMissing(schema: z.ZodType): boolean {
  try {
    return schema.safeParse(undefined).success
  } catch {
    // Schemas with async refinements cannot run synchronously, so they cannot be proven optional.
    return false
  }
}

interface Owned<T> {
  value: T
  owner: string | null
}

export function createContentRegistry(): ContentRegistry {
  const postTypes = new Map<string, Owned<PostTypeDefinition>>()
  const taxonomies = new Map<string, Owned<TaxonomyDefinition>>()
  const extensions = new Map<string, Map<string, Owned<z.ZodType>>>()
  const metaSchemas = new Map<string, z.ZodType<PostMeta>>()
  const blocks = new Map<string, Owned<BlockDefinition>>()
  const postSchemas = new Map<string, PostSchemas>()
  const starters = new Map<string, Owned<StarterDefinition>>()
  const bylines = new Map<string, Owned<string>>()
  const alerts = new Map<string, Owned<AlertsDefinition>>()

  for (const definition of BUILT_IN_POST_TYPES) {
    postTypes.set(definition.slug, { value: definition, owner: null })
  }

  const invalidate = () => {
    metaSchemas.clear()
    postSchemas.clear()
  }

  const registerPostType = (input: PostTypeInput, owner: string | null) => {
    // Keys are checked on the raw input, because Zod records silently drop `__proto__`.
    for (const key of Object.keys(input.meta ?? {})) assertMetaKey(String(input.slug), key)
    const definition = postTypeDefinitionSchema.parse(input)
    const { slug } = definition
    const existing = postTypes.get(slug)
    if (existing) {
      throw new RegistrationError(
        `Post type "${slug}" is already registered by ${existing.owner ?? 'core'}`,
      )
    }
    const extended = extensions.get(slug)
    for (const key of Object.keys(definition.meta)) {
      if (extended?.has(key)) {
        throw new RegistrationError(`Meta field "${key}" on post type "${slug}" is already taken`)
      }
    }
    postTypes.set(slug, { value: definition, owner })
    invalidate()
  }

  const extendPostMeta = (postType: string, fields: MetaShape, owner: string | null) => {
    const parsedType = postTypeSchema.parse(postType)
    for (const key of Object.keys(fields)) assertMetaKey(parsedType, key)
    const parsedFields = metaShapeSchema.parse(fields)
    const own = postTypes.get(parsedType)?.value.meta ?? {}
    const extended = extensions.get(parsedType) ?? new Map<string, Owned<z.ZodType>>()

    // Check everything before storing anything, so a rejected call leaves no partial registration.
    for (const [key, schema] of Object.entries(parsedFields)) {
      if (Object.hasOwn(own, key) || extended.has(key)) {
        throw new RegistrationError(
          `Meta field "${key}" on post type "${parsedType}" is already taken`,
        )
      }
      if (!acceptsMissing(schema)) {
        throw new RegistrationError(
          `Meta field "${key}" on post type "${parsedType}" must be optional or have a default, ` +
            'because existing posts will not have it',
        )
      }
    }
    for (const [key, schema] of Object.entries(parsedFields)) {
      extended.set(key, { value: schema, owner })
    }
    extensions.set(parsedType, extended)
    invalidate()
  }

  const registerTaxonomy = (input: TaxonomyInput, owner: string | null) => {
    const definition = taxonomyDefinitionSchema.parse(input)
    const { slug } = definition
    if (BUILT_IN_TAXONOMIES.has(slug)) {
      throw new RegistrationError(`Taxonomy "${slug}" is built in`)
    }
    const existing = taxonomies.get(slug)
    if (existing) {
      throw new RegistrationError(
        `Taxonomy "${slug}" is already registered by ${existing.owner ?? 'core'}`,
      )
    }
    taxonomies.set(slug, { value: definition, owner })
  }

  const registerBlock = (input: BlockInput, owner: string | null): string => {
    const name = identifierSchema.safeParse(input.name)
    if (!name.success || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(input.name)) {
      throw new RegistrationError(
        `Block name "${input.name}" must be lower-case letters, digits and hyphens`,
      )
    }
    const label = typeof input.label === 'string' ? input.label.trim() : ''
    if (label === '' || label.length > 100) {
      throw new RegistrationError(`Block "${input.name}" needs a label of up to 100 characters`)
    }
    if (!(input.attrs instanceof z.ZodType)) {
      throw new RegistrationError(`Block "${input.name}" needs a Zod schema for its attrs`)
    }
    if (typeof input.render !== 'function') {
      throw new RegistrationError(`Block "${input.name}" needs a render function`)
    }
    const type = `${owner ?? 'core'}:${input.name}`
    if (!isPluginBlockType(type)) {
      throw new RegistrationError(`Block type "${type}" is too long`)
    }
    if (blocks.has(type)) throw new RegistrationError(`Block "${type}" is already registered`)
    blocks.set(type, {
      value: {
        type,
        label,
        plugin: owner,
        attrs: input.attrs,
        render: input.render as BlockDefinition['render'],
      },
      owner,
    })
    return type
  }

  const withoutDesign = (attrs: Record<string, unknown> | undefined) => {
    const { design: _design, ...rest } = attrs ?? {}
    return rest
  }

  const checkBlock = (
    type: string,
    attrs: Record<string, unknown> | undefined,
  ): BlockCheck | null => {
    const block = blocks.get(type)?.value
    if (!block) return null
    let parsed: z.ZodSafeParseResult<unknown>
    try {
      parsed = block.attrs.safeParse(withoutDesign(attrs))
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    if (parsed.success) return { ok: true, attrs: parsed.data }
    const issue = parsed.error.issues[0]
    return {
      ok: false,
      message: issue
        ? `${issue.path.join('.') || 'settings'}: ${issue.message}`
        : 'Its settings are not valid',
    }
  }

  const renderBlock = (type: string, attrs: Record<string, unknown> | undefined): string | null => {
    const checked = checkBlock(type, attrs)
    if (checked === null) return null
    if (!checked.ok) return ''
    const block = blocks.get(type)?.value
    try {
      return String(block?.render(checked.attrs) ?? '')
    } catch (error) {
      console.error(
        `[plugin:${block?.plugin ?? 'core'}] The block "${type}" could not be drawn`,
        error,
      )
      return ''
    }
  }

  const metaSchemaFor = (postType: string): z.ZodType<PostMeta> => {
    const cached = metaSchemas.get(postType)
    if (cached) return cached
    const shape: MetaShape = {
      seo: seoMetaSchema.optional(),
      css: pageCssSchema.optional(),
      ...postTypes.get(postType)?.value.meta,
    }
    for (const [key, { value }] of extensions.get(postType) ?? []) shape[key] = value
    const schema = z.looseObject(shape) as z.ZodType<PostMeta>
    metaSchemas.set(postType, schema)
    return schema
  }

  const removeOwned = <T>(entries: Map<string, Owned<T>>, owner: string) => {
    for (const [key, entry] of entries) {
      if (entry.owner === owner) entries.delete(key)
    }
  }

  const createApi = (owner: string | null, isClosed: () => boolean): ContentApi => {
    const guard = () => {
      if (isClosed()) throw new RegistrationError(`Plugin "${owner}" is no longer active`)
    }
    return {
      registerPostType(definition) {
        guard()
        registerPostType(definition, owner)
      },
      extendPostMeta(postType, fields) {
        guard()
        extendPostMeta(postType, fields, owner)
      },
      registerTaxonomy(definition) {
        guard()
        registerTaxonomy(definition, owner)
      },
      registerBlock(definition) {
        guard()
        return registerBlock(definition as BlockInput, owner)
      },
      registerStarter(definition) {
        guard()
        const key = owner ?? 'core'
        if (starters.has(key)) throw new RegistrationError(`"${key}" already offers a starter`)
        if (!Number.isInteger(definition.version) || definition.languages.length === 0) {
          throw new RegistrationError('A starter needs a whole version number and a language')
        }
        starters.set(key, { value: definition, owner })
      },
      registerByline(postType, field) {
        guard()
        const type = postTypeSchema.parse(postType)
        if (bylines.has(type)) throw new RegistrationError(`"${type}" already has a byline field`)
        bylines.set(type, { value: metaKey.parse(field), owner })
      },
      registerAlerts(definition) {
        guard()
        const key = owner ?? 'core'
        if (alerts.has(key)) throw new RegistrationError(`"${key}" already has breaking news`)
        alerts.set(key, { value: alertsSchema.parse(definition), owner })
      },
    }
  }

  return {
    ...createApi(null, () => false),
    getPostType: (slug) => postTypes.get(slug)?.value,
    listPostTypes: () => Array.from(postTypes.values(), (entry) => entry.value),
    listTaxonomies: () => Array.from(taxonomies.values(), (entry) => entry.value),
    metaSchemaFor,
    postSchemasFor(postType) {
      const cached = postSchemas.get(postType)
      if (cached) return cached
      // `prefault` runs a missing `meta` through the schema, so a type with required fields rejects
      // it. `default` would skip validation and let the post through.
      const schemas = createPostSchemas(
        metaSchemaFor(postType).prefault({}) as unknown as z.ZodType<PostMeta>,
      )
      postSchemas.set(postType, schemas)
      return schemas
    },
    getBlock: (type) => blocks.get(type)?.value,
    bylineFields: () => new Map(Array.from(bylines, ([type, entry]) => [type, entry.value])),
    getAlerts: () => alerts.values().next().value?.value,
    listStarters: () =>
      Array.from(starters, ([plugin, entry]) => ({ plugin, starter: entry.value })),
    listBlocks: () => Array.from(blocks.values(), (entry) => entry.value),
    checkBlock,
    renderBlock,
    orphanedExtensions() {
      return Array.from(extensions.entries())
        .filter(([postType, fields]) => fields.size > 0 && !postTypes.has(postType))
        .map(([postType]) => postType)
    },
    scoped(owner) {
      let closed = false
      return {
        api: createApi(owner, () => closed),
        close() {
          closed = true
          removeOwned(postTypes, owner)
          removeOwned(taxonomies, owner)
          removeOwned(blocks, owner)
          removeOwned(starters, owner)
          removeOwned(bylines, owner)
          removeOwned(alerts, owner)
          for (const fields of extensions.values()) removeOwned(fields, owner)
          invalidate()
        },
      }
    },
  }
}
