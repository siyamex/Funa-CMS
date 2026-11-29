CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`account_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_provider_account_uq` ON `accounts` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`parent_id` text,
	`author_id` text,
	`author_name` text NOT NULL,
	`author_email` text,
	`author_url` text,
	`content` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `comments`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "comments_status_ck" CHECK("status" in ('pending', 'approved', 'spam', 'trash')),
	CONSTRAINT "comments_parent_ck" CHECK("parent_id" is null or "parent_id" <> "id")
);
--> statement-breakpoint
CREATE INDEX `comments_post_idx` ON `comments` (`post_id`,`status`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `comments_moderation_idx` ON `comments` (`status`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `comments_parent_idx` ON `comments` (`parent_id`) WHERE "parent_id" is not null;--> statement-breakpoint
CREATE INDEX `comments_author_idx` ON `comments` (`author_id`) WHERE "author_id" is not null;--> statement-breakpoint
CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer,
	`height` integer,
	`checksum` text,
	`url` text NOT NULL,
	`storage_provider` text NOT NULL,
	`storage_key` text NOT NULL,
	`alt_text` text,
	`caption` text,
	`variants` text DEFAULT '[]' NOT NULL,
	`uploaded_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "media_storage_provider_ck" CHECK("storage_provider" in ('local', 'r2', 's3')),
	CONSTRAINT "media_size_ck" CHECK("size" >= 0),
	CONSTRAINT "media_variants_json_ck" CHECK(json_valid("variants"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_storage_object_uq` ON `media` (`storage_provider`,`storage_key`);--> statement-breakpoint
CREATE INDEX `media_library_idx` ON `media` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `media_mime_idx` ON `media` (`mime_type`,`created_at`);--> statement-breakpoint
CREATE INDEX `media_uploader_idx` ON `media` (`uploaded_by`);--> statement-breakpoint
CREATE INDEX `media_checksum_idx` ON `media` (`checksum`);--> statement-breakpoint
CREATE TABLE `posts` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text DEFAULT 'post' NOT NULL,
	`slug` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`excerpt` text,
	`content_ast` text NOT NULL,
	`content_html` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`author_id` text NOT NULL,
	`featured_image_id` text,
	`parent_id` text,
	`locale` text,
	`direction` text,
	`meta` text DEFAULT '{}' NOT NULL,
	`comments_enabled` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`published_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`featured_image_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`parent_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "posts_status_ck" CHECK("status" in ('draft', 'pending', 'published', 'scheduled', 'archived')),
	CONSTRAINT "posts_direction_ck" CHECK("direction" in ('ltr', 'rtl')),
	CONSTRAINT "posts_published_at_ck" CHECK("status" not in ('published', 'scheduled') or "published_at" is not null),
	CONSTRAINT "posts_version_ck" CHECK("version" >= 1),
	CONSTRAINT "posts_parent_ck" CHECK("parent_id" is null or "parent_id" <> "id"),
	CONSTRAINT "posts_content_ast_json_ck" CHECK(json_valid("content_ast")),
	CONSTRAINT "posts_meta_json_ck" CHECK(json_valid("meta"))
);
--> statement-breakpoint
CREATE INDEX `posts_slug_idx` ON `posts` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `posts_root_slug_uq` ON `posts` (`type`,`slug`) WHERE "parent_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `posts_child_slug_uq` ON `posts` (`type`,`parent_id`,`slug`) WHERE "parent_id" is not null;--> statement-breakpoint
CREATE INDEX `posts_feed_idx` ON `posts` (`type`,`status`,`published_at`,`id`);--> statement-breakpoint
CREATE INDEX `posts_author_feed_idx` ON `posts` (`author_id`,`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `posts_admin_idx` ON `posts` (`type`,`updated_at`,`id`);--> statement-breakpoint
CREATE INDEX `posts_scheduled_idx` ON `posts` (`published_at`) WHERE "status" = 'scheduled';--> statement-breakpoint
CREATE INDEX `posts_parent_idx` ON `posts` (`parent_id`) WHERE "parent_id" is not null;--> statement-breakpoint
CREATE INDEX `posts_featured_image_idx` ON `posts` (`featured_image_id`) WHERE "featured_image_id" is not null;--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`last_request` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rate_limits_key_uq` ON `rate_limits` (`key`);--> statement-breakpoint
CREATE TABLE `revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`version` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`excerpt` text,
	`content_ast` text,
	`content_patch` text,
	`meta` text DEFAULT '{}' NOT NULL,
	`message` text,
	`author_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "revisions_kind_ck" CHECK("kind" in ('snapshot', 'diff')),
	CONSTRAINT "revisions_version_ck" CHECK("version" >= 1),
	CONSTRAINT "revisions_payload_ck" CHECK(("kind" = 'snapshot' and "content_ast" is not null and "content_patch" is null) or ("kind" = 'diff' and "content_patch" is not null and "content_ast" is null)),
	CONSTRAINT "revisions_content_ast_json_ck" CHECK("content_ast" is null or json_valid("content_ast")),
	CONSTRAINT "revisions_content_patch_json_ck" CHECK("content_patch" is null or json_valid("content_patch")),
	CONSTRAINT "revisions_meta_json_ck" CHECK(json_valid("meta"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revisions_post_version_uq` ON `revisions` (`post_id`,`version`);--> statement-breakpoint
CREATE INDEX `revisions_author_idx` ON `revisions` (`author_id`);--> statement-breakpoint
CREATE INDEX `revisions_created_idx` ON `revisions` (`created_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`impersonated_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`impersonated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_uq` ON `sessions` (`token`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`autoload` integer DEFAULT false NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "settings_value_json_ck" CHECK(json_valid("value"))
);
--> statement-breakpoint
CREATE INDEX `settings_autoload_idx` ON `settings` (`key`) WHERE "autoload" = 1;--> statement-breakpoint
CREATE TABLE `taxonomies` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`hierarchical` integer DEFAULT false NOT NULL,
	`post_types` text DEFAULT '["post"]' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "taxonomies_post_types_json_ck" CHECK(json_valid("post_types"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `taxonomies_slug_uq` ON `taxonomies` (`slug`);--> statement-breakpoint
CREATE TABLE `term_relationships` (
	`post_id` text NOT NULL,
	`term_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`post_id`, `term_id`),
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `term_relationships_term_idx` ON `term_relationships` (`term_id`,`post_id`);--> statement-breakpoint
CREATE TABLE `terms` (
	`id` text PRIMARY KEY NOT NULL,
	`taxonomy_id` text NOT NULL,
	`parent_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`meta` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`taxonomy_id`) REFERENCES `taxonomies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "terms_parent_ck" CHECK("parent_id" is null or "parent_id" <> "id"),
	CONSTRAINT "terms_meta_json_ck" CHECK(json_valid("meta"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `terms_taxonomy_slug_uq` ON `terms` (`taxonomy_id`,`slug`);--> statement-breakpoint
CREATE INDEX `terms_parent_idx` ON `terms` (`parent_id`) WHERE "parent_id" is not null;--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'subscriber' NOT NULL,
	`banned` integer DEFAULT false NOT NULL,
	`ban_reason` text,
	`ban_expires` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "users_role_ck" CHECK("role" in ('super_admin', 'editor', 'author', 'contributor', 'subscriber'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uq` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `users_role_idx` ON `users` (`role`);--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verifications_identifier_idx` ON `verifications` (`identifier`);--> statement-breakpoint
CREATE INDEX `verifications_expires_idx` ON `verifications` (`expires_at`);