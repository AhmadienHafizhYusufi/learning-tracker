import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  uniqueIndex,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const topicStatus = pgEnum("topic_status", ["todo", "in_progress", "done"]);

export const resourceType = pgEnum("resource_type", [
  "video",
  "article",
  "course",
  "docs",
  "other",
]);

/** Pengguna aplikasi — dibuat otomatis saat pertama kali login dengan GitHub */
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  // ID numerik GitHub: tidak berubah walau username diganti
  githubId: text("github_id").notNull().unique(),
  login: text("login").notNull(),
  name: text("name"),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }).notNull().defaultNow(),
});

/*
 * Setiap tabel data punya user_id. Sesi & resource sebenarnya bisa ditelusuri
 * lewat topik, tapi user_id langsung di tiap tabel membuat filter kepemilikan
 * sederhana dan sulit terlewat: WHERE id = ? AND user_id = ?
 */
const ownerColumn = () =>
  integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

/**
 * User-managed learning categories and subcategories (e.g., "Frontend" -> "React").
 * - `parentId` forms a user-scoped tree; ON DELETE SET NULL ensures deleting a parent
 *   never cascades and destroys child categories or topics.
 * - `position` stores manual drag-and-drop order among siblings (smaller = higher).
 * - Two partial unique indexes enforce sibling name uniqueness (separately for root
 *   categories where `parent_id IS NULL` and subcategories where `parent_id IS NOT NULL`),
 *   allowing different parent categories to share the same subcategory name (e.g. "Dasar").
 */
export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  userId: ownerColumn(),
  parentId: integer("parent_id").references((): AnyPgColumn => categories.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  // Optional sanitized HTML from RichTextEditor (or legacy plain text).
  description: text("description"),
  // Optional free-sized image stored in app-managed upload storage (/api/upload).
  thumbnailUrl: text("thumbnail_url"),
  // Manual vertical order among sibling categories with the same parentId (smaller = higher).
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("categories_user_id_idx").on(t.userId),
  index("categories_parent_id_idx").on(t.parentId),
  uniqueIndex("categories_user_root_name_idx")
    .on(t.userId, t.name)
    .where(sql`${t.parentId} is null`),
  uniqueIndex("categories_user_parent_name_idx")
    .on(t.userId, t.parentId, t.name)
    .where(sql`${t.parentId} is not null`),
]);

/** Topik / materi yang sedang dipelajari */
export const topics = pgTable("topics", {
  id: serial("id").primaryKey(),
  userId: ownerColumn(),
  title: text("title").notNull(),
  // Optional sanitized HTML from RichTextEditor (or legacy plain text).
  description: text("description"),
  // Optional cover/thumbnail image stored in app-managed upload storage (/api/upload).
  thumbnailUrl: text("thumbnail_url"),
  // Nullable FK with ON DELETE SET NULL so deleting a category unassigns its topics
  // (moving them to "Tanpa kategori") instead of cascading and destroying study notes.
  categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
  // Legacy free-text column kept nullable so `db:push` never drops historical values
  // before `db:migrate-categories` backfills `categories` and `topics.category_id`.
  category: text("category"),
  // Manual vertical order among topics within the same category (smaller = higher).
  position: integer("position").notNull().default(0),
  status: topicStatus("status").notNull().default("todo"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  // Berbagi read-only: /p/<publicId>. publicId acak (tidak bisa ditebak) dibuat saat pertama
  // kali dijadikan publik dan tetap sama walau publik dimatikan lalu dinyalakan lagi.
  isPublic: boolean("is_public").notNull().default(false),
  publicId: text("public_id"),
}, (t) => [
  index("topics_user_id_idx").on(t.userId),
  index("topics_category_id_idx").on(t.categoryId),
  // Unique index (bukan unique constraint) → `db:push` tidak menawarkan truncate tabel
  uniqueIndex("topics_public_id_idx").on(t.publicId),
]);

/** Log tiap sesi belajar */
export const studySessions = pgTable("study_sessions", {
  id: serial("id").primaryKey(),
  userId: ownerColumn(),
  topicId: integer("topic_id")
    .notNull()
    .references(() => topics.id, { onDelete: "cascade" }),
  title: text("title"), // nullable agar sesi lama (sebelum ada judul) tetap valid
  date: date("date").notNull(), // format YYYY-MM-DD
  durationMinutes: integer("duration_minutes").notNull(),
  note: text("note"), // HTML dari rich text editor (disanitasi saat disimpan)
  // Urutan tampilan hasil drag & drop (kecil = di atas). Sesi lama bernilai 0,
  // sehingga tetap diurutkan berdasarkan tanggal sampai user mengubah urutannya.
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("study_sessions_user_id_idx").on(t.userId)]);

/** Link course, artikel, video, dll — dilampirkan ke sesi belajar */
export const resources = pgTable("resources", {
  id: serial("id").primaryKey(),
  userId: ownerColumn(),
  topicId: integer("topic_id")
    .notNull()
    .references(() => topics.id, { onDelete: "cascade" }),
  // nullable: resource lama dibuat sebelum resource menjadi bagian dari sesi
  sessionId: integer("session_id").references(() => studySessions.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  url: text("url").notNull(),
  type: resourceType("type").notNull().default("other"),
  done: boolean("done").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("resources_user_id_idx").on(t.userId)]);

export type User = typeof users.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Topic = typeof topics.$inferSelect;
export type StudySession = typeof studySessions.$inferSelect;
export type Resource = typeof resources.$inferSelect;
export type TopicStatus = (typeof topicStatus.enumValues)[number];
export type ResourceType = (typeof resourceType.enumValues)[number];
