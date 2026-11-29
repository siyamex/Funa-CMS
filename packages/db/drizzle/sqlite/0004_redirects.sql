CREATE TABLE `redirects` (
	`path` text PRIMARY KEY NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`source` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "redirects_target_kind_ck" CHECK("target_kind" in ('post', 'term', 'author', 'media'))
);
--> statement-breakpoint
CREATE INDEX `redirects_target_idx` ON `redirects` (`target_kind`,`target_id`);