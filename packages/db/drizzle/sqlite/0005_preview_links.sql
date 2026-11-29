CREATE TABLE `preview_links` (
	`token` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`created_by` text,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `preview_links_post_idx` ON `preview_links` (`post_id`,`expires_at`);--> statement-breakpoint
CREATE INDEX `preview_links_created_by_idx` ON `preview_links` (`created_by`);