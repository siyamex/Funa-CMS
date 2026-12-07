CREATE TABLE `edit_locks` (
	`post_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`acquired_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `edit_locks_user_idx` ON `edit_locks` (`user_id`);--> statement-breakpoint
CREATE TABLE `post_drafts` (
	`post_id` text PRIMARY KEY NOT NULL,
	`title` text,
	`content_ast` text NOT NULL,
	`base_version` integer NOT NULL,
	`updated_by` text,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "post_drafts_content_json_ck" CHECK(json_valid("content_ast"))
);
--> statement-breakpoint
CREATE INDEX `post_drafts_updated_by_idx` ON `post_drafts` (`updated_by`);