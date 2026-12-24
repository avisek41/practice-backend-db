-- Safe backfill for existing Post rows that do not yet have a slug.
-- Review this script, then run it against the database BEFORE `prisma db push`
-- if the live `Post` table already contains rows.
--
-- Why: Phase 8 adds `Post.slug String @unique`. Postgres cannot add a required
-- unique column to a table that already has rows unless every row gets a value.
--
-- Suggested order:
--   1. Run this script (adds a nullable slug, fills it, then enforces NOT NULL + unique).
--   2. Review the generated slugs.
--   3. After you approve, run `npx prisma db push` so Prisma can reconcile the rest
--      of the Phase 8 schema (comments, tags, likes, bookmarks).
--
-- Do not run this against production until you have reviewed the slug values.

ALTER TABLE "Post" ADD COLUMN IF NOT EXISTS "slug" TEXT;

UPDATE "Post"
SET "slug" = CASE
  WHEN trimmed.base = '' THEN 'post-' || "Post"."id"::text
  ELSE trimmed.base || '-' || "Post"."id"::text
END
FROM (
  SELECT
    id,
    trim(both '-' FROM regexp_replace(lower("title"), '[^a-z0-9]+', '-', 'g')) AS base
  FROM "Post"
) AS trimmed
WHERE "Post"."id" = trimmed.id
  AND ("Post"."slug" IS NULL OR "Post"."slug" = '');

ALTER TABLE "Post" ALTER COLUMN "slug" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "Post_slug_key" ON "Post"("slug");
