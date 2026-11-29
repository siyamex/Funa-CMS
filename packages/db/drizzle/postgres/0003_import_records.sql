CREATE TABLE "import_records" (
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"source_id" text NOT NULL,
	"target_id" text NOT NULL,
	"source_url" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_records_pk" PRIMARY KEY("source","kind","source_id"),
	CONSTRAINT "import_records_kind_ck" CHECK ("kind" in ('user', 'term', 'post', 'comment', 'media', 'menu'))
);
--> statement-breakpoint
CREATE INDEX "import_records_target_idx" ON "import_records" USING btree ("kind","target_id");