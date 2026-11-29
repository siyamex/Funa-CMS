-- Revisions are append-only. Deleting is still allowed (post cascade, retention pruning).
-- author_id stays out of the first column list so ON DELETE SET NULL can run, and the second trigger
-- rejects any other change to it.
--
-- drizzle-kit does not track triggers. If a future migration rebuilds this table, recreate both.
CREATE TRIGGER "revisions_immutable"
BEFORE UPDATE OF "id", "post_id", "version", "kind", "title", "excerpt", "content_ast", "content_patch", "meta", "message", "created_at" ON "revisions"
BEGIN
  SELECT RAISE(ABORT, 'revisions are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER "revisions_immutable_author"
BEFORE UPDATE OF "author_id" ON "revisions"
WHEN NEW."author_id" IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'revisions are immutable');
END;
