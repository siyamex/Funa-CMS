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
import { relations } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { notSelfReference, oneOf, publishedAtRequired, raw, revisionPayloadValid } from './_shared'

const id = () => text('id').primaryKey().$defaultFn(newId)

// Millisecond precision matches a JS Date and the SQLite schema. The default microsecond precision
// would break keyset pagination, because a cursor read back through Date no longer equals the row.
const instant = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date', precision: 3 })

// Indexes below stay ascending on purpose. A backward scan of ASC NULLS LAST is exactly the order of
// ORDER BY x DESC, while Drizzle's .desc() would emit DESC NULLS LAST, which that query cannot use.
const timestamps = {
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}

// ---------------------------------------------------------------------------------------------
// Authentication (Better-Auth core tables plus the fields its admin plugin expects)
// ---------------------------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    role: text('role', { enum: roles }).notNull().default(DEFAULT_ROLE),
    banned: boolean('banned').notNull().default(false),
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

export const sessions = pgTable(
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

export const accounts = pgTable(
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

export const verifications = pgTable(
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

export const media = pgTable(
  'media',
  {
    id: id(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    checksum: text('checksum'),
    url: text('url').notNull(),
    storageProvider: text('storage_provider', { enum: storageProviders }).notNull(),
    storageKey: text('storage_key').notNull(),
    altText: text('alt_text'),
    caption: text('caption'),
    variants: jsonb('variants').$type<MediaVariant[]>().notNull().default([]),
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
  ],
)

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

export const posts = pgTable(
  'posts',
  {
    id: id(),
    type: text('type').notNull().default('post'),
    slug: text('slug').notNull(),
    title: text('title').notNull().default(''),
    excerpt: text('excerpt'),
    contentAst: jsonb('content_ast').$type<AstDoc>().notNull().$defaultFn(emptyAstDoc),
    contentHtml: text('content_html'),
    status: text('status', { enum: postStatuses }).notNull().default('draft'),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    featuredImageId: text('featured_image_id').references(() => media.id, { onDelete: 'set null' }),
    parentId: text('parent_id').references((): AnyPgColumn => posts.id, { onDelete: 'set null' }),
    locale: text('locale'),
    direction: text('direction', { enum: textDirections }),
    meta: jsonb('meta').$type<PostMeta>().notNull().default({}),
    commentsEnabled: boolean('comments_enabled').notNull().default(true),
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
    // Postgres only: makes `meta @> '{...}'` containment queries indexable without an EAV table.
    index('posts_meta_gin_idx').using('gin', t.meta.op('jsonb_path_ops')),
    check('posts_status_ck', oneOf('status', postStatuses)),
    check('posts_direction_ck', oneOf('direction', textDirections)),
    check('posts_published_at_ck', publishedAtRequired),
    check('posts_version_ck', raw('"version" >= 1')),
    check('posts_parent_ck', notSelfReference('parent_id')),
  ],
)

/**
 * Immutable history. A database trigger (see the `revisions_immutable` migration) rejects updates to
 * everything except `author_id`, which has to stay writable so `ON DELETE SET NULL` can run.
 *
 * `snapshot` rows hold a full AST and `diff` rows hold an RFC 6902 patch against the previous version,
 * so rollback replays forward from the nearest snapshot.
 */
export const revisions = pgTable(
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
    contentAst: jsonb('content_ast').$type<AstDoc>(),
    contentPatch: jsonb('content_patch').$type<JsonPatch>(),
    meta: jsonb('meta').$type<PostMeta>().notNull().default({}),
    message: text('message'),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('revisions_post_version_uq').on(t.postId, t.version),
    index('revisions_author_idx').on(t.authorId),
    index('revisions_created_idx').on(t.createdAt),
    check('revisions_kind_ck', oneOf('kind', revisionKinds)),
    check('revisions_version_ck', raw('"version" >= 1')),
    check('revisions_payload_ck', revisionPayloadValid),
  ],
)

// ---------------------------------------------------------------------------------------------
// Taxonomies
// ---------------------------------------------------------------------------------------------

export const taxonomies = pgTable(
  'taxonomies',
  {
    id: id(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    hierarchical: boolean('hierarchical').notNull().default(false),
    postTypes: jsonb('post_types').$type<string[]>().notNull().default(['post']),
    ...timestamps,
  },
  (t) => [uniqueIndex('taxonomies_slug_uq').on(t.slug)],
)

export const terms = pgTable(
  'terms',
  {
    id: id(),
    taxonomyId: text('taxonomy_id')
      .notNull()
      .references(() => taxonomies.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnyPgColumn => terms.id, { onDelete: 'set null' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    meta: jsonb('meta').$type<TermMeta>().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('terms_taxonomy_slug_uq').on(t.taxonomyId, t.slug),
    index('terms_parent_idx').on(t.parentId).where(raw('"parent_id" is not null')),
    check('terms_parent_ck', notSelfReference('parent_id')),
  ],
)

export const termRelationships = pgTable(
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

export const comments = pgTable(
  'comments',
  {
    id: id(),
    postId: text('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnyPgColumn => comments.id, {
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

export const rateLimits = pgTable(
  'rate_limits',
  {
    id: id(),
    key: text('key').notNull(),
    count: integer('count').notNull(),
    lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('rate_limits_key_uq').on(t.key)],
)

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export const settings = pgTable(
  'settings',
  {
    key: text('key').primaryKey(),
    value: jsonb('value').$type<unknown>().notNull(),
    autoload: boolean('autoload').notNull().default(false),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [index('settings_autoload_idx').on(t.key).where(raw('"autoload" = true'))],
)

/** See the SQLite schema. */
export const cacheTags = pgTable(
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

/** See the SQLite schema. */
export const importRecords = pgTable(
  'import_records',
  {
    source: text('source').notNull(),
    kind: text('kind', { enum: importKinds }).notNull(),
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
    sourceUrl: text('source_url'),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'import_records_pk', columns: [t.source, t.kind, t.sourceId] }),
    index('import_records_target_idx').on(t.kind, t.targetId),
    check('import_records_kind_ck', oneOf('kind', importKinds)),
  ],
)

/** See the SQLite schema. */
export const redirects = pgTable(
  'redirects',
  {
    path: text('path').primaryKey(),
    targetKind: text('target_kind', { enum: redirectTargets }).notNull(),
    targetId: text('target_id').notNull(),
    source: text('source'),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('redirects_target_idx').on(t.targetKind, t.targetId),
    check('redirects_target_kind_ck', oneOf('target_kind', redirectTargets)),
  ],
)

/** Private links to a draft. See the SQLite schema. */
export const previewLinks = pgTable(
  'preview_links',
  {
    token: text('token').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: instant('expires_at').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('preview_links_post_idx').on(t.postId, t.expiresAt),
    index('preview_links_created_by_idx').on(t.createdBy),
  ],
)

/** Unpublished changes to a live page. See the SQLite schema. */
export const postDrafts = pgTable(
  'post_drafts',
  {
    postId: text('post_id')
      .primaryKey()
      .references(() => posts.id, { onDelete: 'cascade' }),
    title: text('title'),
    contentAst: jsonb('content_ast').$type<AstDoc>().notNull(),
    baseVersion: integer('base_version').notNull(),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (t) => [index('post_drafts_updated_by_idx').on(t.updatedBy)],
)

/** Who is editing a page right now. See the SQLite schema. */
export const editLocks = pgTable(
  'edit_locks',
  {
    postId: text('post_id')
      .primaryKey()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    acquiredAt: instant('acquired_at').notNull().defaultNow(),
    expiresAt: instant('expires_at').notNull(),
  },
  (t) => [index('edit_locks_user_idx').on(t.userId)],
)

/** What's been sent with the site's forms. See the SQLite schema. */
export const formSubmissions = pgTable(
  'form_submissions',
  {
    id: id(),
    formId: text('form_id').notNull(),
    formName: text('form_name').notNull(),
    postId: text('post_id').references(() => posts.id, { onDelete: 'set null' }),
    data: jsonb('data').$type<unknown>().notNull(),
    status: text('status', { enum: formSubmissionStatuses }).notNull().default('new'),
    ipAddress: text('ip_address'),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('form_submissions_form_idx').on(t.formId, t.createdAt),
    index('form_submissions_status_idx').on(t.status, t.createdAt),
    index('form_submissions_post_idx').on(t.postId),
    check('form_submissions_status_ck', oneOf('status', formSubmissionStatuses)),
  ],
)

/** Files sent with a form. See the SQLite schema. */
export const formFiles = pgTable(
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
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [index('form_files_submission_idx').on(t.submissionId)],
)

/**
 * Each post's words as plain text, without its markup, for the site's search: searching the HTML would
 * match class names and attributes. Kept beside the post rather than in it, so the API never sends it,
 * and rewritten whenever the post's HTML is.
 */
export const postSearch = pgTable('post_search', {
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
