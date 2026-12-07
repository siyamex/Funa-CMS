/**
 * The database schema: 19 tables, available in two dialects.
 *
 *   users, sessions, accounts, verifications   Better-Auth identity plus RBAC role
 *   rate_limits                                Better-Auth rate limit counters
 *   posts, revisions                           Content as JSON AST, with immutable history
 *   comments                                   Threaded, moderated, plain-text comments
 *   taxonomies, terms, term_relationships      Categories, tags, custom taxonomies
 *   media                                      Uploads and their generated variants
 *   settings                                   Namespaced JSON configuration
 *   cache_tags                                 Versions that tell cached responses they're stale
 *   import_records                             What an import brought in, so re-runs skip it
 *   redirects                                  Old addresses, and what each leads to now
 *   preview_links                              Private links to drafts, until they expire
 *   post_drafts                                Unpublished changes to live pages
 *   edit_locks                                 Who is editing a page now, for a minute at a time
 *   form_submissions, form_files               What's sent with the site's forms
 *
 * Drizzle's table builders are specific to a dialect, so the definitions live in `schema/sqlite.ts`
 * and `schema/postgres.ts`. `test/parity.test.ts` fails if the two ever drift apart.
 *
 * Import a dialect namespace from here. Bundles that target one engine can import
 * `@funa-cms/db/schema/sqlite` or `/postgres` directly.
 */
import type { InferInsertModel, InferSelectModel } from 'drizzle-orm'
import * as postgres from './schema/postgres'
import * as sqlite from './schema/sqlite'

export { postgres, sqlite }

export type SqliteSchema = typeof sqlite
export type PostgresSchema = typeof postgres

// Row types are written once because the parity test proves both dialects produce identical types.
export type User = InferSelectModel<typeof sqlite.users>
export type NewUser = InferInsertModel<typeof sqlite.users>
export type Session = InferSelectModel<typeof sqlite.sessions>
export type NewSession = InferInsertModel<typeof sqlite.sessions>
export type Account = InferSelectModel<typeof sqlite.accounts>
export type NewAccount = InferInsertModel<typeof sqlite.accounts>
export type Verification = InferSelectModel<typeof sqlite.verifications>
export type NewVerification = InferInsertModel<typeof sqlite.verifications>
export type Media = InferSelectModel<typeof sqlite.media>
export type NewMedia = InferInsertModel<typeof sqlite.media>
export type Post = InferSelectModel<typeof sqlite.posts>
export type NewPost = InferInsertModel<typeof sqlite.posts>
export type Revision = InferSelectModel<typeof sqlite.revisions>
export type NewRevision = InferInsertModel<typeof sqlite.revisions>
export type Taxonomy = InferSelectModel<typeof sqlite.taxonomies>
export type NewTaxonomy = InferInsertModel<typeof sqlite.taxonomies>
export type Term = InferSelectModel<typeof sqlite.terms>
export type NewTerm = InferInsertModel<typeof sqlite.terms>
export type TermRelationship = InferSelectModel<typeof sqlite.termRelationships>
export type NewTermRelationship = InferInsertModel<typeof sqlite.termRelationships>
export type Comment = InferSelectModel<typeof sqlite.comments>
export type NewComment = InferInsertModel<typeof sqlite.comments>
export type RateLimit = InferSelectModel<typeof sqlite.rateLimits>
export type Setting = InferSelectModel<typeof sqlite.settings>
export type NewSetting = InferInsertModel<typeof sqlite.settings>
export type CacheTag = InferSelectModel<typeof sqlite.cacheTags>
export type ImportRecord = InferSelectModel<typeof sqlite.importRecords>
export type NewImportRecord = InferInsertModel<typeof sqlite.importRecords>
export type Redirect = InferSelectModel<typeof sqlite.redirects>
export type NewRedirect = InferInsertModel<typeof sqlite.redirects>
export type PreviewLink = InferSelectModel<typeof sqlite.previewLinks>
export type NewPreviewLink = InferInsertModel<typeof sqlite.previewLinks>
export type PostDraft = InferSelectModel<typeof sqlite.postDrafts>
export type NewPostDraft = InferInsertModel<typeof sqlite.postDrafts>
export type EditLock = InferSelectModel<typeof sqlite.editLocks>
export type NewEditLock = InferInsertModel<typeof sqlite.editLocks>
export type FormSubmission = InferSelectModel<typeof sqlite.formSubmissions>
export type NewFormSubmission = InferInsertModel<typeof sqlite.formSubmissions>
export type FormFile = InferSelectModel<typeof sqlite.formFiles>
export type NewFormFile = InferInsertModel<typeof sqlite.formFiles>
export type PostSearch = InferSelectModel<typeof sqlite.postSearch>
