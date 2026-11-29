CREATE TABLE `import_records` (
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`source_id` text NOT NULL,
	`target_id` text NOT NULL,
	`source_url` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`source`, `kind`, `source_id`),
	CONSTRAINT "import_records_kind_ck" CHECK("kind" in ('user', 'term', 'post', 'comment', 'media', 'menu'))
);
--> statement-breakpoint
CREATE INDEX `import_records_target_idx` ON `import_records` (`kind`,`target_id`);