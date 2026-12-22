// One-time, idempotent migration: promote free-text `topics.category` values
// into first-class rows in the `categories` table and link them via `topics.category_id`.
//
// Run BEFORE or INSTEAD OF `npm run db:push` on an existing database:
//   npm run db:migrate-categories
//
// Safe to re-run: every DDL statement checks IF NOT EXISTS / pg_constraint,
// and backfill only fills rows where `category_id IS NULL`. Everything runs
// inside a single transaction so any failure leaves the database untouched.
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("❌ DATABASE_URL tidak ditemukan di .env");
  process.exit(1);
}
if (url.includes("-pooler.")) {
  console.log("❌ Pakai koneksi langsung (host tanpa -pooler) untuk migrasi.");
  process.exit(1);
}

const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });

try {
  await sql.begin(async (tx) => {
    // 1. Create `categories` table matching the Drizzle schema definition in src/db/schema.ts.
    await tx`
      CREATE TABLE IF NOT EXISTS "categories" (
        "id" serial PRIMARY KEY NOT NULL,
        "user_id" integer NOT NULL,
        "name" text NOT NULL,
        "description" text,
        "thumbnail_url" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      )`;
    // Ensure thumbnail_url exists even if `categories` was created by an earlier run of this script.
    await tx`ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "thumbnail_url" text`;

    const catFk = "categories_user_id_users_id_fk";
    const [catFkExists] = await tx`SELECT 1 FROM pg_constraint WHERE conname = ${catFk}`;
    if (!catFkExists) {
      await tx`
        ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_users_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "public"."users"("id")
        ON DELETE cascade ON UPDATE no action`;
    }

    await tx`CREATE INDEX IF NOT EXISTS "categories_user_id_idx" ON "categories" USING btree ("user_id")`;
    await tx`CREATE UNIQUE INDEX IF NOT EXISTS "categories_user_name_idx" ON "categories" USING btree ("user_id", "name")`;

    // 2. Add `category_id` and `thumbnail_url` columns + nullable FK (ON DELETE SET NULL) + index on `topics`.
    await tx`ALTER TABLE "topics" ADD COLUMN IF NOT EXISTS "category_id" integer`;
    await tx`ALTER TABLE "topics" ADD COLUMN IF NOT EXISTS "thumbnail_url" text`;

    const topicCatFk = "topics_category_id_categories_id_fk";
    const [topicCatFkExists] = await tx`SELECT 1 FROM pg_constraint WHERE conname = ${topicCatFk}`;
    if (!topicCatFkExists) {
      await tx`
        ALTER TABLE "topics" ADD CONSTRAINT "topics_category_id_categories_id_fk"
        FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id")
        ON DELETE set null ON UPDATE no action`;
    }
    await tx`CREATE INDEX IF NOT EXISTS "topics_category_id_idx" ON "topics" USING btree ("category_id")`;

    // 3. Backfill distinct trimmed legacy category labels per user into `categories`.
    // ON CONFLICT DO NOTHING keeps re-runs idempotent if categories were already created.
    const inserted = await tx`
      INSERT INTO "categories" ("user_id", "name")
      SELECT DISTINCT "user_id", btrim("category")
      FROM "topics"
      WHERE "category" IS NOT NULL AND btrim("category") <> ''
      ON CONFLICT ("user_id", "name") DO NOTHING
      RETURNING "id"`;

    // 4. Link existing unlinked topics to their matching category row for the same user.
    const linked = await tx`
      UPDATE "topics" t
      SET "category_id" = c."id", "category" = c."name"
      FROM "categories" c
      WHERE t."category_id" IS NULL
        AND t."category" IS NOT NULL
        AND btrim(t."category") <> ''
        AND c."user_id" = t."user_id"
        AND c."name" = btrim(t."category")`;

    console.log(`✔ Kategori baru dibuat dari data lama: ${inserted.length}`);
    console.log(`✔ Topik terhubung ke kategori: ${linked.count}`);
  });
  console.log("\nSelesai. Lanjutkan dengan: npm run db:push  (seharusnya tidak ada perubahan lagi)");
} catch (e) {
  console.log("❌ Migrasi gagal, tidak ada yang diubah:", e.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
