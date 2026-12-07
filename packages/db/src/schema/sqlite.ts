import {
  type AstDoc,
  commentStatuses,
  DEFAULT_ROLE,
  emptyAstDoc,
  formSubmissionStatuses,
  importKinds,
  type JsonPatch,
  type MediaVariant,
  newId,
  type PostMeta,
  postStatuses,
  redirectTargets,
  revisionKinds,
  roles,
  storageProviders,
  type TermMeta,
  textDirections,
} from '@funa-cms/shared'
import { relations, sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import { notSelfReference, oneOf, publishedAtRequired, raw, revisionPayloadValid } from './_shared'

const id = () => text('id').primaryKey().$defaultFn(newId)

// Stored as epoch milliseconds so ordering and range queries use plain integer comparison.
// Indexes below stay ascending: SQLite scans them backwards to serve ORDER BY ... DESC.
const instant = (name: string) => integer(name, { mode: 'timestamp_ms' })
const nowMs = sql`(cast(unixepoch('subsec') * 1000 as integer))`

const flag = (name: string) => integer(name, { mode: 'boolean' })

// SQLite stores JSON as text, so CHECK (json_valid(...)) supplies what jsonb gives Postgres for free.
const json = (name: string) => text(name, { mode: 'json' })
const jsonValid = (column: string) => raw(`json_valid("${column}")`)
const jsonValidOrNull = (column: string) => raw(`"${column}" is null or json_valid("${column}")`)

const timestamps = {
  createdAt: instant('created_at').notNull().default(nowMs),
  updatedAt: instant('updated_at')
    .notNull()
    .default(nowMs)
    .$onUpdate(() => new Date()),
}

// ---------------------------------------------------------------------------------------------
// Authentication (Better-Auth core tables plus the fields its admin plugin expects)
// ---------------------------------------------------------------------------------------------

export const users = sqliteTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    emailVerified: flag('email_verified').notNull().default(false),
    image: text('image'),
    role: text('role', { enum: roles }).notNull().default(DEFAULT_ROLE),
    banned: flag('banned').notNull().default(false),
    banReason: text('ban_reason'),
    banExpires: instant('ban_expires'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_uq').on(t.email),
    index('users_role_idx').on(t.role),
    check('users_role_ck', oneOf('role', roles)),
  ],
)

export const sessions = sqliteTable(
  'sessions',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    expiresAt: instant('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    impersonatedBy: text('impersonated_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('sessions_token_uq').on(t.token),
    index('sessions_user_idx').on(t.userId),
    index('sessions_expires_idx').on(t.expiresAt),
  ],
)

export const accounts = sqliteTable(
  'accounts',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    providerId: text('provider_id').notNull(),
    accountId: text('account_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: instant('access_token_expires_at'),
    refreshTokenExpiresAt: instant('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('accounts_provider_account_uq').on(t.providerId, t.accountId),
    index('accounts_user_idx').on(t.userId),
  ],
)

export const verifications = sqliteTable(
  'verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: instant('expires_at').notNull(),
    ...timestamps,
  },
  (t) => [
    index('verifications_identifier_idx').on(t.identifier),
    index('verifications_expires_idx').on(t.expiresAt),
  ],
)

// ---------------------------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------------------------

export const media = sqliteTable(
  'media',
  {
    id: id(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    size: integer('size', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    checksum: text('checksum'),
    url: text('url').notNull(),
    storageProvider: text('storage_provider', { enum: storageProviders }).notNull(),
    storageKey: text('storage_key').notNull(),
    altText: text('alt_text'),
    caption: text('caption'),
    variants: json('variants').$type<MediaVariant[]>().notNull().default([]),
    uploadedBy: text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('media_storage_object_uq').on(t.storageProvider, t.storageKey),
    index('media_library_idx').on(t.createdAt, t.id),
    index('media_mime_idx').on(t.mimeType, t.createdAt),
    index('media_uploader_idx').on(t.uploadedBy),
    index('media_checksum_idx').on(t.checksum),
    check('media_storage_provider_ck', oneOf('storage_provider', storageProviders)),
    check('media_size_ck', raw('"size" >= 0')),
    check('media_variants_json_ck', jsonValid('variants')),
  ],
)

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

export const posts = sqliteTable(
  'posts',
  {
    id: id(),
    type: text('type').notNull().default('post'),
    slug: text('slug').notNull(),
    title: text('title').notNull().default(''),
    excerpt: text('excerpt'),
    contentAst: json('content_ast').$type<AstDoc>().notNull().$defaultFn(emptyAstDoc),
    contentHtml: text('content_html'),
    status: text('status', { enum: postStatuses }).notNull().default('draft'),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    featuredImageId: text('featured_image_id').references(() => media.id, { onDelete: 'set null' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => posts.id, {
      onDelete: 'set null',
    }),
    locale: text('locale'),
    direction: text('direction', { enum: textDirections }),
    meta: json('meta').$type<PostMeta>().notNull().default({}),
    commentsEnabled: flag('comments_enabled').notNull().default(true),
    version: integer('version').notNull().default(1),
    publishedAt: instant('published_at'),
    ...timestamps,
  },
  (t) => [
    index('posts_slug_idx').on(t.slug),
    uniqueIndex('posts_root_slug_uq').on(t.type, t.slug).where(raw('"parent_id" is null')),
    uniqueIndex('posts_child_slug_uq')
      .on(t.type, t.parentId, t.slug)
      .where(raw('"parent_id" is not null')),
    index('posts_feed_idx').on(t.type, t.status, t.publishedAt, t.id),
    index('posts_author_feed_idx').on(t.authorId, t.status, t.publishedAt),
    index('posts_admin_idx').on(t.type, t.updatedAt, t.id),
    index('posts_scheduled_idx').on(t.publishedAt).where(raw(`"status" = 'scheduled'`)),
    index('posts_parent_idx').on(t.parentId).where(raw('"parent_id" is not null')),
    index('posts_featured_image_idx')
      .on(t.featuredImageId)
      .where(raw('"featured_image_id" is not null')),
    check('posts_status_ck', oneOf('status', postStatuses)),
    check('posts_direction_ck', oneOf('direction', textDirections)),
    check('posts_published_at_ck', publishedAtRequired),
    check('posts_version_ck', raw('"version" >= 1')),
    check('posts_parent_ck', notSelfReference('parent_id')),
    check('posts_content_ast_json_ck', jsonValid('content_ast')),
    check('posts_meta_json_ck', jsonValid('meta')),
  ],
)

/**
 * Immutable history. A database trigger (see the `revisions_immutable` migration) rejects updates to
 * everything except `author_id`, which has to stay writable so `ON DELETE SET NULL` can run.
 *
 * `snapshot` rows hold a full AST and `diff` rows hold an RFC 6902 patch against the previous version,
 * so rollback replays forward from the nearest snapshot.
 */
export const revisions = sqliteTable(
  'revisions',
  {
    id: id(),
    postId: text('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    kind: text('kind', { enum: revisionKinds }).notNull(),
    title: text('title').notNull(),
    excerpt: text('excerpt'),
    contentAst: json('content_ast').$type<AstDoc>(),
    contentPatch: json('content_patch').$type<JsonPatch>(),
    meta: json('meta').$type<PostMeta>().notNull().default({}),
    message: text('message'),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [
    uniqueIndex('revisions_post_version_uq').on(t.postId, t.version),
    index('revisions_author_idx').on(t.authorId),
    index('revisions_created_idx').on(t.createdAt),
    check('revisions_kind_ck', oneOf('kind', revisionKinds)),
    check('revisions_version_ck', raw('"version" >= 1')),
    check('revisions_payload_ck', revisionPayloadValid),
    check('revisions_content_ast_json_ck', jsonValidOrNull('content_ast')),
    check('revisions_content_patch_json_ck', jsonValidOrNull('content_patch')),
    check('revisions_meta_json_ck', jsonValid('meta')),
  ],
)

// ---------------------------------------------------------------------------------------------
// Taxonomies
// ---------------------------------------------------------------------------------------------

export const taxonomies = sqliteTable(
  'taxonomies',
  {
    id: id(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    hierarchical: flag('hierarchical').notNull().default(false),
    postTypes: json('post_types').$type<string[]>().notNull().default(['post']),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('taxonomies_slug_uq').on(t.slug),
    check('taxonomies_post_types_json_ck', jsonValid('post_types')),
  ],
)

export const terms = sqliteTable(
  'terms',
  {
    id: id(),
    taxonomyId: text('taxonomy_id')
      .notNull()
      .references(() => taxonomies.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => terms.id, {
      onDelete: 'set null',
    }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    meta: json('meta').$type<TermMeta>().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('terms_taxonomy_slug_uq').on(t.taxonomyId, t.slug),
    index('terms_parent_idx').on(t.parentId).where(raw('"parent_id" is not null')),
    check('terms_parent_ck', notSelfReference('parent_id')),
    check('terms_meta_json_ck', jsonValid('meta')),
  ],
)

export const termRelationships = sqliteTable(
  'term_relationships',
  {
    postId: text('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'term_relationships_pk', columns: [t.postId, t.termId] }),
    index('term_relationships_term_idx').on(t.termId, t.postId),
  ],
)

// ---------------------------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------------------------

export const comments = sqliteTable(
  'comments',
  {
    id: id(),
    postId: text('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => comments.id, {
      onDelete: 'set null',
    }),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    // A snapshot rather than a join, so a comment keeps its byline after the account is deleted.
    authorName: text('author_name').notNull(),
    authorEmail: text('author_email'),
    authorUrl: text('author_url'),
    // Plain text, escaped when rendered. Comments never store HTML.
    content: text('content').notNull(),
    status: text('status', { enum: commentStatuses }).notNull().default('pending'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (t) => [
    index('comments_post_idx').on(t.postId, t.status, t.createdAt, t.id),
    index('comments_moderation_idx').on(t.status, t.createdAt, t.id),
    index('comments_parent_idx').on(t.parentId).where(raw('"parent_id" is not null')),
    index('comments_author_idx').on(t.authorId).where(raw('"author_id" is not null')),
    check('comments_status_ck', oneOf('status', commentStatuses)),
    check('comments_parent_ck', notSelfReference('parent_id')),
  ],
)

// ---------------------------------------------------------------------------------------------
// Rate limits (Better-Auth, kept in the database so limits hold across Worker isolates and replicas)
// ---------------------------------------------------------------------------------------------

export const rateLimits = sqliteTable(
  'rate_limits',
  {
    id: id(),
    key: text('key').notNull(),
    count: integer('count').notNull(),
    lastRequest: integer('last_request', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('rate_limits_key_uq').on(t.key)],
)

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export const settings = sqliteTable(
  'settings',
  {
    key: text('key').primaryKey(),
    value: json('value').$type<unknown>().notNull(),
    autoload: flag('autoload').notNull().default(false),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [
    index('settings_autoload_idx').on(t.key).where(raw('"autoload" = 1')),
    check('settings_value_json_ck', jsonValid('value')),
  ],
)

/**
 * One counter per cache tag, such as `post:<id>`. A cached response records the counters of its tags
 * when it's made, and is stale once any of them has moved on. Kept in the database because it's the one
 * store every server and Worker isolate sees the same way at once.
 */
export const cacheTags = sqliteTable(
  'cache_tags',
  {
    tag: text('tag').primaryKey(),
    version: integer('version').notNull().default(0),
    updatedAt: timestamps.updatedAt,
  },
  () => [check('cache_tags_version_ck', raw('"version" >= 0'))],
)

// ---------------------------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------------------------

/**
 * What an import brought in, by where it came from, so running it again skips what's already here.
 * `source` names the exported site, so two sites' items with the same ids never collide. `target_id`
 * points into the table `kind` names, so it can't have a foreign key: a record whose row was deleted
 * since is simply imported again, as importers usually do.
 */
export const importRecords = sqliteTable(
  'import_records',
  {
    source: text('source').notNull(),
    kind: text('kind', { enum: importKinds }).notNull(),
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
    /** The item's address on the old site, for redirecting old links. */
    sourceUrl: text('source_url'),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [
    primaryKey({ name: 'import_records_pk', columns: [t.source, t.kind, t.sourceId] }),
    index('import_records_target_idx').on(t.kind, t.targetId),
    check('import_records_kind_ck', oneOf('kind', importKinds)),
  ],
)

/**
 * Old addresses, such as an old site's `/2025/03/15/a-post/` or `/?p=21`, and what each leads to
 * now. `path` is the address as `oldAddressKeys` writes it. The target is named rather than its
 * address, so a redirect still lands after a slug changes, and one whose target is gone simply misses.
 */
export const redirects = sqliteTable(
  'redirects',
  {
    path: text('path').primaryKey(),
    targetKind: text('target_kind', { enum: redirectTargets }).notNull(),
    targetId: text('target_id').notNull(),
    /** Which import made it, such as `wxr:https://old.example.com`. */
    source: text('source'),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [
    index('redirects_target_idx').on(t.targetKind, t.targetId),
    check('redirects_target_kind_ck', oneOf('target_kind', redirectTargets)),
  ],
)

/**
 * Private links to a draft, as `/?preview=<token>`: anyone holding one sees the post as the site would
 * show it, without signing in, until `expires_at`. Deleting the row stops the link at once, and a link
 * goes with its post.
 */
export const previewLinks = sqliteTable(
  'preview_links',
  {
    token: text('token').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: instant('expires_at').notNull(),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [
    index('preview_links_post_idx').on(t.postId, t.expiresAt),
    index('preview_links_created_by_idx').on(t.createdBy),
  ],
)

/**
 * The unpublished changes to a live page, kept apart from it so that visitors keep seeing the page as
 * published until someone publishes. One per page: saving again replaces it. `base_version` is the
 * page's version it was made from, so a draft that's gone stale can be told from a current one.
 */
export const postDrafts = sqliteTable(
  'post_drafts',
  {
    postId: text('post_id')
      .primaryKey()
      .references(() => posts.id, { onDelete: 'cascade' }),
    title: text('title'),
    contentAst: json('content_ast').$type<AstDoc>().notNull(),
    baseVersion: integer('base_version').notNull(),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: instant('updated_at').notNull().default(nowMs),
  },
  (t) => [
    check('post_drafts_content_json_ck', jsonValid('content_ast')),
    index('post_drafts_updated_by_idx').on(t.updatedBy),
  ],
)

/**
 * Who is editing a page right now. A lock lasts a minute and is renewed while the editor is open, so
 * one left behind by a closed laptop frees itself.
 */
export const editLocks = sqliteTable(
  'edit_locks',
  {
    postId: text('post_id')
      .primaryKey()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    acquiredAt: instant('acquired_at').notNull().default(nowMs),
    expiresAt: instant('expires_at').notNull(),
  },
  (t) => [index('edit_locks_user_idx').on(t.userId)],
)

/**
 * What's been sent with the site's forms. `form_id` names the form in the page it's on, and
 * `form_name` and each answer's label are kept as they were then, so a submission reads the same after
 * the form changes or goes. `data` holds the answers, as `FormAnswer`s.
 */
export const formSubmissions = sqliteTable(
  'form_submissions',
  {
    id: id(),
    formId: text('form_id').notNull(),
    formName: text('form_name').notNull(),
    postId: text('post_id').references(() => posts.id, { onDelete: 'set null' }),
    data: json('data').$type<unknown>().notNull(),
    status: text('status', { enum: formSubmissionStatuses }).notNull().default('new'),
    /** Where it was sent from, for telling people from bots. */
    ipAddress: text('ip_address'),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [
    index('form_submissions_form_idx').on(t.formId, t.createdAt),
    index('form_submissions_status_idx').on(t.status, t.createdAt),
    index('form_submissions_post_idx').on(t.postId),
    check('form_submissions_status_ck', oneOf('status', formSubmissionStatuses)),
    check('form_submissions_data_json_ck', jsonValid('data')),
  ],
)

/** Files sent with a form, kept privately in media storage, and served only to those who may read them. */
export const formFiles = sqliteTable(
  'form_files',
  {
    id: id(),
    submissionId: text('submission_id')
      .notNull()
      .references(() => formSubmissions.id, { onDelete: 'cascade' }),
    field: text('field').notNull(),
    name: text('name').notNull(),
    mimeType: text('mime_type').notNull(),
    size: integer('size').notNull(),
    storageKey: text('storage_key').notNull(),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [index('form_files_submission_idx').on(t.submissionId)],
)

/**
 * Each post's words as plain text, without its markup, for the site's search: searching the HTML would
 * match class names and attributes. Kept beside the post rather than in it, so the API never sends it,
 * and rewritten whenever the post's HTML is.
 */
export const postSearch = sqliteTable('post_search', {
  postId: text('post_id')
    .primaryKey()
    .references(() => posts.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
})

// ---------------------------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions, { relationName: 'sessionUser' }),
  accounts: many(accounts),
  posts: many(posts),
  media: many(media),
  revisions: many(revisions),
  comments: many(comments),
}))

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
    relationName: 'sessionUser',
  }),
  impersonator: one(users, {
    fields: [sessions.impersonatedBy],
    references: [users.id],
    relationName: 'sessionImpersonator',
  }),
}))

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}))

export const mediaRelations = relations(media, ({ one, many }) => ({
  uploader: one(users, { fields: [media.uploadedBy], references: [users.id] }),
  featuredInPosts: many(posts),
}))

export const postsRelations = relations(posts, ({ one, many }) => ({
  author: one(users, { fields: [posts.authorId], references: [users.id] }),
  featuredImage: one(media, { fields: [posts.featuredImageId], references: [media.id] }),
  parent: one(posts, {
    fields: [posts.parentId],
    references: [posts.id],
    relationName: 'postHierarchy',
  }),
  children: many(posts, { relationName: 'postHierarchy' }),
  revisions: many(revisions),
  termRelationships: many(termRelationships),
  comments: many(comments),
}))

export const revisionsRelations = relations(revisions, ({ one }) => ({
  post: one(posts, { fields: [revisions.postId], references: [posts.id] }),
  author: one(users, { fields: [revisions.authorId], references: [users.id] }),
}))

export const commentsRelations = relations(comments, ({ one, many }) => ({
  post: one(posts, { fields: [comments.postId], references: [posts.id] }),
  author: one(users, { fields: [comments.authorId], references: [users.id] }),
  parent: one(comments, {
    fields: [comments.parentId],
    references: [comments.id],
    relationName: 'commentThread',
  }),
  replies: many(comments, { relationName: 'commentThread' }),
}))

export const taxonomiesRelations = relations(taxonomies, ({ many }) => ({
  terms: many(terms),
}))

export const termsRelations = relations(terms, ({ one, many }) => ({
  taxonomy: one(taxonomies, { fields: [terms.taxonomyId], references: [taxonomies.id] }),
  parent: one(terms, {
    fields: [terms.parentId],
    references: [terms.id],
    relationName: 'termHierarchy',
  }),
  children: many(terms, { relationName: 'termHierarchy' }),
  termRelationships: many(termRelationships),
}))

export const termRelationshipsRelations = relations(termRelationships, ({ one }) => ({
  post: one(posts, { fields: [termRelationships.postId], references: [posts.id] }),
  term: one(terms, { fields: [termRelationships.termId], references: [terms.id] }),
}))
