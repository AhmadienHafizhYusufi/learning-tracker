"use server";

import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import {
  categories,
  resources,
  resourceType,
  studySessions,
  topics,
  topicStatus,
} from "@/db/schema";
import { todayISO } from "@/lib/format";
import { collectRecordImageUrls, deleteUnusedImages, extractImageUrls } from "@/lib/image-cleanup";
import { imageOwner, isAllowedImageSrc } from "@/lib/note-image";
import { sanitizeNote } from "@/lib/sanitize";
import { getUserId } from "@/auth";

// ---------- Helpers ----------

/**
 * Server action bisa dipanggil langsung lewat HTTP dengan ID apa saja,
 * jadi setiap action:
 *  1. mengambil userId dari session (bukan dari form!), dan
 *  2. menyaring setiap UPDATE/DELETE dengan `id = ? AND user_id = ?`,
 * sehingga user tidak bisa menyentuh data milik user lain.
 */
async function requireUser(): Promise<number> {
  const userId = await getUserId();
  if (!userId) throw new Error("Silakan login terlebih dahulu");
  return userId;
}

/** Pastikan topik ada dan milik user ini */
async function ownsTopic(userId: number, topicId: number) {
  const [row] = await db
    .select({ id: topics.id })
    .from(topics)
    .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
  return Boolean(row);
}

/**
 * Verify that `categoryId` exists and belongs to `userId`.
 * Returning the owned row lets callers validate ownership and sync the legacy
 * `topics.category` label in a single database lookup.
 */
async function findOwnedCategory(userId: number, categoryId: number) {
  const [row] = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)));
  return row ?? null;
}

const id = z.coerce.number().int().positive();

// Accepts an empty select option (""), null, or undefined as "no category" (null),
// while rejecting non-numeric or non-positive values when a value is supplied.
const optionalId = z
  .union([z.literal(""), z.undefined(), z.null(), id])
  .transform((v) => (typeof v === "number" ? v : null));

// Matches `sessionSchema.note` so rich text descriptions with code blocks, tables,
// and inline images have the same payload budget across sessions, categories, and topics.
const richDescription = z.string().max(100_000, "Deskripsi terlalu panjang").optional();

const rawThumbnail = z.string().max(500).optional();

/**
 * Validate that an optional thumbnail URL is either blank or points to an uploaded image
 * stored in app-managed storage and owned by `userId`. Prevents hotlinking external URLs
 * and stops a user from referencing another user's uploaded files.
 */
function validateThumbnailUrl(
  userId: number,
  raw: string | null | undefined,
): { ok: true; url: string | null } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, url: null };
  if (!isAllowedImageSrc(trimmed) || imageOwner(trimmed) !== userId) {
    return { ok: false, error: "URL thumbnail tidak valid" };
  }
  return { ok: true, url: trimmed };
}

function parse<T extends z.ZodType>(schema: T, formData: FormData): z.infer<T> {
  const result = schema.safeParse(Object.fromEntries(formData));
  if (!result.success) {
    throw new Error(result.error.issues.map((i) => i.message).join(", "));
  }
  return result.data;
}

/** Detect PostgreSQL unique constraint violations (SQLSTATE 23505), including wrapped causes. */
function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; cause?: unknown };
  return e.code === "23505" || isUniqueViolation(e.cause);
}

/** Catatan (HTML) dari sesi-sesi milik user — untuk tahu gambar mana yang perlu dibersihkan */
async function sessionNotes(userId: number, where: { sessionId?: number; topicId?: number }) {
  const rows = await db
    .select({ note: studySessions.note })
    .from(studySessions)
    .where(
      and(
        eq(studySessions.userId, userId),
        where.sessionId ? eq(studySessions.id, where.sessionId) : undefined,
        where.topicId ? eq(studySessions.topicId, where.topicId) : undefined,
      ),
    );
  return rows.flatMap((r) => extractImageUrls(r.note));
}

/** Hapus file gambar yang tidak dipakai lagi — setelah respons terkirim, supaya UI tidak menunggu */
function cleanupImagesLater(userId: number, urls: string[]) {
  if (urls.length) after(() => deleteUnusedImages(userId, urls));
}

/**
 * Revalidate every route whose aggregated stats or listings can change after a mutation.
 * Using `revalidatePath("/categories", "layout")` invalidates `/categories`,
 * `/categories/[id]`, and `/categories/uncategorized` together.
 */
function refresh(topicId?: number) {
  revalidatePath("/");
  revalidatePath("/categories", "layout");
  revalidatePath("/topics");
  if (topicId) revalidatePath(`/topics/${topicId}`);
}

export type ActionResult = { ok: true } | { ok: false; error: string };

// ---------- Kategori ----------

const categorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Nama kategori wajib diisi")
    .max(100, "Nama kategori maksimal 100 karakter"),
  parentId: optionalId,
  description: richDescription,
  thumbnailUrl: rawThumbnail,
});

/** Match categories that belong to the same sibling group (`parent_id IS NULL` or `parent_id = ?`). */
function parentCondition(parentId: number | null) {
  return parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId);
}

/**
 * Verify that assigning `candidateParentId` as the parent of `categoryId` will not create
 * a cycle (e.g. A -> B -> A) by walking up the user's category ancestor chain.
 */
async function wouldCreateCategoryCycle(
  userId: number,
  categoryId: number,
  candidateParentId: number,
): Promise<boolean> {
  if (candidateParentId === categoryId) return true;
  const rows = await db
    .select({ id: categories.id, parentId: categories.parentId })
    .from(categories)
    .where(eq(categories.userId, userId));
  const parentById = new Map(rows.map((r) => [r.id, r.parentId]));
  const seen = new Set<number>([categoryId]);
  let cur: number | null = candidateParentId;
  while (cur !== null) {
    if (seen.has(cur)) return true;
    seen.add(cur);
    cur = parentById.get(cur) ?? null;
  }
  return false;
}

/**
 * Create a new category or subcategory owned by the signed-in user.
 * Appends the new category at the bottom of its sibling group (`max(position) + 1`) and
 * returns ActionResult so client forms render validation errors inline.
 */
export async function createCategory(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = categorySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const { name, parentId, description, thumbnailUrl } = parsed.data;
  const thumb = validateThumbnailUrl(userId, thumbnailUrl);
  if (!thumb.ok) return thumb;

  if (parentId !== null) {
    const ownedParent = await findOwnedCategory(userId, parentId);
    if (!ownedParent) return { ok: false, error: "Kategori induk tidak ditemukan" };
  }

  // Enforce case-insensitive uniqueness among siblings under the same parent category.
  const [duplicate] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.userId, userId),
        parentCondition(parentId),
        sql`lower(${categories.name}) = lower(${name})`,
      ),
    );
  if (duplicate) return { ok: false, error: "Kategori dengan nama ini sudah ada di tingkat yang sama" };

  try {
    await db.transaction(async (tx) => {
      const [{ maxPos }] = await tx
        .select({ maxPos: sql<number>`coalesce(max(${categories.position}), -1)`.mapWith(Number) })
        .from(categories)
        .where(and(eq(categories.userId, userId), parentCondition(parentId)));

      await tx.insert(categories).values({
        userId,
        parentId,
        name,
        description: description ? sanitizeNote(description) : null,
        thumbnailUrl: thumb.url,
        position: maxPos + 1,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { ok: false, error: "Kategori dengan nama ini sudah ada di tingkat yang sama" };
    }
    throw err;
  }

  refresh();
  return { ok: true };
}

/**
 * Rename or update the parent/description/thumbnail of an existing category owned by the user.
 * Prevents cycles when reparenting, appends to the end of the new sibling group if `parentId`
 * changed, and cleans up replaced/removed images asynchronously.
 */
export async function updateCategory(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = categorySchema.extend({ id }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const { id: categoryId, parentId, name, description, thumbnailUrl } = parsed.data;
  const thumb = validateThumbnailUrl(userId, thumbnailUrl);
  if (!thumb.ok) return thumb;

  if (parentId !== null) {
    const ownedParent = await findOwnedCategory(userId, parentId);
    if (!ownedParent) return { ok: false, error: "Kategori induk tidak ditemukan" };
    if (await wouldCreateCategoryCycle(userId, categoryId, parentId)) {
      return {
        ok: false,
        error: "Kategori induk tidak valid (tidak boleh memilih kategori ini sendiri atau sub kategorinya)",
      };
    }
  }

  // Check duplicates against other siblings under the target parent, allowing casing-only edits on self.
  const [duplicate] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.userId, userId),
        parentCondition(parentId),
        ne(categories.id, categoryId),
        sql`lower(${categories.name}) = lower(${name})`,
      ),
    );
  if (duplicate) return { ok: false, error: "Kategori dengan nama ini sudah ada di tingkat yang sama" };

  const [previous] = await db
    .select({
      parentId: categories.parentId,
      thumbnailUrl: categories.thumbnailUrl,
      description: categories.description,
    })
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)));
  if (!previous) return { ok: false, error: "Kategori tidak ditemukan" };

  try {
    const updated = await db.transaction(async (tx) => {
      let nextPosition: number | undefined;
      if (previous.parentId !== parentId) {
        // When moving into a different parent, append cleanly after the new siblings.
        const [{ maxPos }] = await tx
          .select({ maxPos: sql<number>`coalesce(max(${categories.position}), -1)`.mapWith(Number) })
          .from(categories)
          .where(and(eq(categories.userId, userId), parentCondition(parentId)));
        nextPosition = maxPos + 1;
      }

      const rows = await tx
        .update(categories)
        .set({
          parentId,
          name,
          description: description ? sanitizeNote(description) : null,
          thumbnailUrl: thumb.url,
          ...(nextPosition !== undefined ? { position: nextPosition } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
        .returning({ id: categories.id });
      if (!rows.length) return false;

      await tx
        .update(topics)
        .set({ category: name })
        .where(and(eq(topics.categoryId, categoryId), eq(topics.userId, userId)));
      return true;
    });
    if (!updated) return { ok: false, error: "Kategori tidak ditemukan" };
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { ok: false, error: "Kategori dengan nama ini sudah ada di tingkat yang sama" };
    }
    throw err;
  }

  cleanupImagesLater(userId, collectRecordImageUrls(previous));
  refresh();
  return { ok: true };
}

/**
 * Persist manual vertical drag-and-drop order for a sibling group of categories.
 * `parentId` is `null` for top-level categories on `/categories` or the parent category ID
 * for subcategories on `/categories/[id]`.
 */
export async function reorderCategories(
  parentId: number | null,
  orderedIds: number[],
): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = z
    .object({
      parentId: z.union([z.null(), id]),
      orderedIds: z.array(id).min(1).max(1000),
    })
    .safeParse({ parentId, orderedIds });
  if (!parsed.success) return { ok: false, error: "Data urutan kategori tidak valid" };

  const ids = parsed.data.orderedIds;
  if (new Set(ids).size !== ids.length) return { ok: false, error: "Data urutan kategori tidak valid" };

  // Verify every ID belongs to this user AND sits in the exact target sibling group.
  const owned = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        inArray(categories.id, ids),
        eq(categories.userId, userId),
        parentCondition(parsed.data.parentId),
      ),
    );
  if (owned.length !== ids.length) return { ok: false, error: "Kategori tidak ditemukan" };

  const cases = sql.join(
    // Explicit ::int casts prevent Postgres from typing bound parameters as text in CASE branches.
    ids.map((cid, i) => sql`when ${cid}::int then ${i}::int`),
    sql` `,
  );
  await db
    .update(categories)
    .set({ position: sql`case ${categories.id} ${cases} end` })
    .where(and(inArray(categories.id, ids), eq(categories.userId, userId)));

  refresh();
  return { ok: true };
}

/**
 * Delete a category owned by the signed-in user without deleting its topics or subcategories.
 * - Direct topics move to "Tanpa kategori" (FK ON DELETE SET NULL + clearing legacy label).
 * - Direct child subcategories are promoted to the deleted category's parent (`targetParentId`),
 *   disambiguating their name if a sibling with the same name already exists at the destination.
 */
export async function deleteCategory(categoryId: number, goToList = false): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = id.safeParse(categoryId);
  if (!parsed.success) return { ok: false, error: "Kategori tidak valid" };

  const deleted = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: categories.id,
        name: categories.name,
        parentId: categories.parentId,
        thumbnailUrl: categories.thumbnailUrl,
        description: categories.description,
      })
      .from(categories)
      .where(and(eq(categories.id, parsed.data), eq(categories.userId, userId)));
    if (!target) return null;

    const children = await tx
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(and(eq(categories.parentId, target.id), eq(categories.userId, userId)));

    if (children.length > 0) {
      // Collect existing names at the destination parent so promoted children never hit a unique violation.
      const destSiblings = await tx
        .select({ id: categories.id, name: categories.name, position: categories.position })
        .from(categories)
        .where(
          and(
            eq(categories.userId, userId),
            parentCondition(target.parentId),
            ne(categories.id, target.id),
          ),
        );
      const takenNames = new Set(destSiblings.map((s) => s.name.toLowerCase()));
      let nextPos = destSiblings.reduce((max, s) => Math.max(max, s.position), -1) + 1;

      for (const child of children) {
        let nextName = child.name;
        if (takenNames.has(nextName.toLowerCase())) {
          const base = `${child.name} (${target.name})`.slice(0, 96);
          nextName = base;
          let suffix = 2;
          while (takenNames.has(nextName.toLowerCase())) {
            nextName = `${base.slice(0, 92)} ${suffix++}`;
          }
        }
        takenNames.add(nextName.toLowerCase());
        await tx
          .update(categories)
          .set({ parentId: target.parentId, name: nextName, position: nextPos++, updatedAt: new Date() })
          .where(and(eq(categories.id, child.id), eq(categories.userId, userId)));
      }
    }

    await tx
      .update(topics)
      .set({ category: null })
      .where(and(eq(topics.categoryId, target.id), eq(topics.userId, userId)));

    await tx
      .delete(categories)
      .where(and(eq(categories.id, target.id), eq(categories.userId, userId)));

    return target;
  });

  if (!deleted) return { ok: false, error: "Kategori tidak ditemukan atau sudah dihapus" };

  cleanupImagesLater(userId, collectRecordImageUrls(deleted));
  refresh();
  if (goToList) redirect(deleted.parentId ? `/categories/${deleted.parentId}` : "/categories");
  return { ok: true };
}

// ---------- Topik ----------

const topicSchema = z.object({
  title: z.string().trim().min(1, "Judul topik wajib diisi").max(200),
  categoryId: optionalId,
  description: richDescription,
  thumbnailUrl: rawThumbnail,
  status: z.enum(topicStatus.enumValues).default("todo"),
});

/** Match topics belonging to the same category bucket (`category_id IS NULL` or `category_id = ?`). */
function topicCategoryCondition(categoryId: number | null) {
  return categoryId === null ? isNull(topics.categoryId) : eq(topics.categoryId, categoryId);
}

/**
 * Create a new topic owned by the signed-in user with optional thumbnail and rich-text description.
 * Appends the new topic at the bottom of its destination category (`max(position) + 1`).
 * Returns ActionResult on validation/ownership errors so TopicForm can show inline feedback;
 * redirects to the newly created topic page on success.
 */
export async function createTopic(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = topicSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { categoryId, description, thumbnailUrl, ...data } = parsed.data;

  const thumb = validateThumbnailUrl(userId, thumbnailUrl);
  if (!thumb.ok) return thumb;

  // Verify category ownership before linking so a forged form cannot attach another user's category.
  const ownedCategory = categoryId !== null ? await findOwnedCategory(userId, categoryId) : null;
  if (categoryId !== null && !ownedCategory) {
    return { ok: false, error: "Kategori tidak ditemukan" };
  }

  const targetCategoryId = ownedCategory?.id ?? null;
  const row = await db.transaction(async (tx) => {
    const [{ maxPos }] = await tx
      .select({ maxPos: sql<number>`coalesce(max(${topics.position}), -1)`.mapWith(Number) })
      .from(topics)
      .where(and(eq(topics.userId, userId), topicCategoryCondition(targetCategoryId)));

    const [inserted] = await tx
      .insert(topics)
      .values({
        ...data,
        userId,
        categoryId: targetCategoryId,
        category: ownedCategory?.name ?? null,
        position: maxPos + 1,
        description: description ? sanitizeNote(description) : null,
        thumbnailUrl: thumb.url,
        completedAt: data.status === "done" ? new Date() : null,
      })
      .returning({ id: topics.id });
    return inserted;
  });

  refresh();
  redirect(`/topics/${row.id}`);
}

/**
 * Update a topic owned by the signed-in user, sanitizing rich-text description HTML,
 * validating thumbnail ownership, appending to the end of the destination category if
 * `categoryId` changed, and cleaning up any replaced/removed images afterwards.
 */
export async function updateTopic(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = topicSchema.extend({ id }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { id: topicId, categoryId, description, thumbnailUrl, ...data } = parsed.data;

  const thumb = validateThumbnailUrl(userId, thumbnailUrl);
  if (!thumb.ok) return thumb;

  const ownedCategory = categoryId !== null ? await findOwnedCategory(userId, categoryId) : null;
  if (categoryId !== null && !ownedCategory) {
    return { ok: false, error: "Kategori tidak ditemukan" };
  }

  const [previous] = await db
    .select({
      categoryId: topics.categoryId,
      thumbnailUrl: topics.thumbnailUrl,
      description: topics.description,
    })
    .from(topics)
    .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
  if (!previous) return { ok: false, error: "Topik tidak ditemukan" };

  const targetCategoryId = ownedCategory?.id ?? null;
  await db.transaction(async (tx) => {
    let nextPosition: number | undefined;
    if (previous.categoryId !== targetCategoryId) {
      // Moving into another category appends after its existing topics rather than colliding at 0.
      const [{ maxPos }] = await tx
        .select({ maxPos: sql<number>`coalesce(max(${topics.position}), -1)`.mapWith(Number) })
        .from(topics)
        .where(and(eq(topics.userId, userId), topicCategoryCondition(targetCategoryId)));
      nextPosition = maxPos + 1;
    }

    await tx
      .update(topics)
      .set({
        ...data,
        categoryId: targetCategoryId,
        category: ownedCategory?.name ?? null,
        ...(nextPosition !== undefined ? { position: nextPosition } : {}),
        description: description ? sanitizeNote(description) : null,
        thumbnailUrl: thumb.url,
        updatedAt: new Date(),
        completedAt: data.status === "done" ? new Date() : null,
      })
      .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
  });

  cleanupImagesLater(userId, collectRecordImageUrls(previous));
  refresh(topicId);
  return { ok: true };
}

export async function setTopicStatus(formData: FormData) {
  const userId = await requireUser();
  const { id: topicId, status } = parse(
    z.object({ id, status: z.enum(topicStatus.enumValues) }),
    formData,
  );
  await db
    .update(topics)
    .set({ status, updatedAt: new Date(), completedAt: status === "done" ? new Date() : null })
    .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
  refresh(topicId);
}

/**
 * Move a single topic directly into a target category/subcategory (or "Tanpa kategori" when blank).
 * Used by the inline category selector in `TopicList` / `SortableTopicList`; verifies ownership
 * of both the topic and the destination category and appends the topic at the bottom of the target.
 */
export async function setTopicCategory(formData: FormData) {
  const userId = await requireUser();
  const { id: topicId, categoryId } = parse(
    z.object({ id, categoryId: optionalId }),
    formData,
  );

  const ownedCategory = categoryId !== null ? await findOwnedCategory(userId, categoryId) : null;
  if (categoryId !== null && !ownedCategory) {
    throw new Error("Kategori tidak ditemukan");
  }

  const targetCategoryId = ownedCategory?.id ?? null;
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ categoryId: topics.categoryId })
      .from(topics)
      .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
    if (!existing || existing.categoryId === targetCategoryId) return;

    const [{ maxPos }] = await tx
      .select({ maxPos: sql<number>`coalesce(max(${topics.position}), -1)`.mapWith(Number) })
      .from(topics)
      .where(and(eq(topics.userId, userId), topicCategoryCondition(targetCategoryId)));

    await tx
      .update(topics)
      .set({
        categoryId: targetCategoryId,
        category: ownedCategory?.name ?? null,
        position: maxPos + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
  });
  refresh(topicId);
}

/**
 * Bulk-assign one or more existing topics owned by the user into a target category or subcategory.
 * Appends each moved topic sequentially after the destination category's current maximum position.
 */
export async function assignTopicsToCategory(
  categoryId: number,
  topicIds: number[],
): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = z
    .object({
      categoryId: id,
      topicIds: z.array(id).min(1, "Pilih minimal satu topik").max(500),
    })
    .safeParse({ categoryId, topicIds });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const ownedCategory = await findOwnedCategory(userId, parsed.data.categoryId);
  if (!ownedCategory) return { ok: false, error: "Kategori tidak ditemukan" };

  const uniqueIds = [...new Set(parsed.data.topicIds)];
  const updatedIds = await db.transaction(async (tx) => {
    const ownedTopics = await tx
      .select({ id: topics.id })
      .from(topics)
      .where(and(inArray(topics.id, uniqueIds), eq(topics.userId, userId)));
    if (!ownedTopics.length) return [];

    const [{ maxPos }] = await tx
      .select({ maxPos: sql<number>`coalesce(max(${topics.position}), -1)`.mapWith(Number) })
      .from(topics)
      .where(and(eq(topics.userId, userId), eq(topics.categoryId, ownedCategory.id)));

    const idsToMove = ownedTopics.map((r) => r.id);
    const posCases = sql.join(
      idsToMove.map((tid, i) => sql`when ${tid}::int then ${maxPos + 1 + i}::int`),
      sql` `,
    );
    await tx
      .update(topics)
      .set({
        categoryId: ownedCategory.id,
        category: ownedCategory.name,
        position: sql`case ${topics.id} ${posCases} end`,
        updatedAt: new Date(),
      })
      .where(and(inArray(topics.id, idsToMove), eq(topics.userId, userId)));

    return idsToMove;
  });

  if (!updatedIds.length) return { ok: false, error: "Topik tidak ditemukan" };

  refresh();
  for (const tid of updatedIds) revalidatePath(`/topics/${tid}`);
  return { ok: true };
}

/**
 * Persist manual vertical drag-and-drop order for topics inside a category/subcategory
 * (or inside "Tanpa kategori" when `categoryId` is `null`).
 */
export async function reorderTopics(
  categoryId: number | null,
  orderedIds: number[],
): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = z
    .object({
      categoryId: z.union([z.null(), id]),
      orderedIds: z.array(id).min(1).max(1000),
    })
    .safeParse({ categoryId, orderedIds });
  if (!parsed.success) return { ok: false, error: "Data urutan topik tidak valid" };

  const ids = parsed.data.orderedIds;
  if (new Set(ids).size !== ids.length) return { ok: false, error: "Data urutan topik tidak valid" };

  // Verify every ID belongs to this user AND sits in the exact target category bucket.
  const owned = await db
    .select({ id: topics.id })
    .from(topics)
    .where(
      and(
        inArray(topics.id, ids),
        eq(topics.userId, userId),
        topicCategoryCondition(parsed.data.categoryId),
      ),
    );
  if (owned.length !== ids.length) return { ok: false, error: "Topik tidak ditemukan" };

  const cases = sql.join(
    // Explicit ::int casts prevent Postgres from typing bound parameters as text in CASE branches.
    ids.map((tid, i) => sql`when ${tid}::int then ${i}::int`),
    sql` `,
  );
  await db
    .update(topics)
    .set({ position: sql`case ${topics.id} ${cases} end` })
    .where(and(inArray(topics.id, ids), eq(topics.userId, userId)));

  refresh();
  return { ok: true };
}

/**
 * Nyalakan/matikan halaman publik read-only sebuah topik (/p/<publicId>).
 * publicId dibuat sekali saat pertama dinyalakan, lalu dipakai terus.
 */
export async function setTopicPublic(
  topicId: number,
  makePublic: boolean,
): Promise<{ ok: true; publicId: string | null } | { ok: false; error: string }> {
  const userId = await requireUser();
  const parsed = id.safeParse(topicId);
  if (!parsed.success || typeof makePublic !== "boolean") return { ok: false, error: "Data tidak valid" };

  const [row] = await db
    .update(topics)
    .set({
      isPublic: makePublic,
      // Isi publicId hanya kalau belum ada (12 karakter acak, tidak bisa ditebak)
      publicId: sql`coalesce(${topics.publicId}, ${randomBytes(9).toString("base64url")})`,
    })
    .where(and(eq(topics.id, parsed.data), eq(topics.userId, userId)))
    .returning({ publicId: topics.publicId });
  if (!row) return { ok: false, error: "Topik tidak ditemukan" };

  refresh(parsed.data);
  if (row.publicId) revalidatePath(`/p/${row.publicId}`);
  return { ok: true, publicId: row.publicId };
}

/**
 * Hapus topik beserta semua sesi, resource, dan file gambarnya (FK on delete cascade).
 * Dipanggil dari dialog konfirmasi (daftar topik & halaman topik).
 * `goToList`: dihapus dari halaman topik itu sendiri → pindah ke halaman kategori asalnya
 * (atau ke daftar kategori kalau topiknya tidak berkategori).
 */
export async function deleteTopic(topicId: number, goToList = false): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = id.safeParse(topicId);
  if (!parsed.success) return { ok: false, error: "Topik tidak valid" };

  const images = await sessionNotes(userId, { topicId: parsed.data });
  const deleted = await db
    .delete(topics)
    .where(and(eq(topics.id, parsed.data), eq(topics.userId, userId)))
    .returning({
      id: topics.id,
      categoryId: topics.categoryId,
      thumbnailUrl: topics.thumbnailUrl,
      description: topics.description,
    });
  if (!deleted.length) return { ok: false, error: "Topik tidak ditemukan atau sudah dihapus" };

  cleanupImagesLater(userId, [...images, ...collectRecordImageUrls(deleted[0])]);
  refresh();
  if (goToList) {
    const dest = deleted[0].categoryId ? `/categories/${deleted[0].categoryId}` : "/categories";
    redirect(dest);
  }
  return { ok: true };
}

// ---------- Sesi belajar ----------

const sessionSchema = z.object({
  topicId: id,
  title: z.string().trim().min(1, "Judul sesi wajib diisi").max(200),
  date: z.iso.date("Format tanggal tidak valid").default(() => todayISO()),
  durationMinutes: z.coerce
    .number({ error: "Durasi wajib diisi" })
    .int()
    .min(1, "Durasi minimal 1 menit")
    .max(24 * 60, "Durasi maksimal 24 jam"),
  note: z.string().max(100_000, "Catatan terlalu panjang").optional(),
});

const sessionResourceSchema = z.object({
  title: z.string().trim().min(1, "Judul resource wajib diisi").max(200),
  // Hanya http/https — "javascript:" dsb. ditolak (bisa jadi XSS di halaman publik)
  url: z.url({ protocol: /^https?$/, error: "URL resource harus diawali http:// atau https://" }),
  type: z.enum(resourceType.enumValues).default("other"),
});

type SessionResource = z.infer<typeof sessionResourceSchema>;

/** Baca resource dari field berulang: resourceTitle, resourceUrl, resourceType */
function parseSessionResources(formData: FormData): SessionResource[] | { error: string } {
  const titles = formData.getAll("resourceTitle").map(String);
  const urls = formData.getAll("resourceUrl").map(String);
  const types = formData.getAll("resourceType").map(String);
  const links: SessionResource[] = [];
  for (let i = 0; i < titles.length; i++) {
    // Baris yang judul & URL-nya kosong diabaikan
    if (!titles[i]?.trim() && !urls[i]?.trim()) continue;
    const r = sessionResourceSchema.safeParse({
      title: titles[i] || urls[i],
      url: urls[i],
      type: types[i] || undefined,
    });
    if (!r.success) return { error: `Resource #${i + 1}: ${r.error.issues[0].message}` };
    links.push(r.data);
  }
  return links;
}

/**
 * Catat sesi + resource-nya. Mengembalikan hasil (bukan throw) supaya
 * pesan error bisa ditampilkan langsung di form.
 * Resource dikirim sebagai field berulang: resourceTitle, resourceUrl, resourceType.
 */
export async function logSession(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = sessionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { note, ...data } = parsed.data;

  const links = parseSessionResources(formData);
  if ("error" in links) return { ok: false, error: links.error };

  // topicId datang dari form → pastikan topiknya milik user ini
  if (!(await ownsTopic(userId, data.topicId))) return { ok: false, error: "Topik tidak ditemukan" };

  await db.transaction(async (tx) => {
    // Place every new session strictly below the last existing session in this topic.
    // Defaulting `coalesce(..., -1)` ensures the first session starts at position 0 (matching
    // `reorderSessions` 0-based indexing) while still appending after legacy negative or zero positions.
    const [{ maxPos }] = await tx
      .select({ maxPos: sql<number>`coalesce(max(${studySessions.position}), -1)`.mapWith(Number) })
      .from(studySessions)
      .where(and(eq(studySessions.topicId, data.topicId), eq(studySessions.userId, userId)));

    const [session] = await tx
      .insert(studySessions)
      .values({ ...data, userId, position: maxPos + 1, note: note ? sanitizeNote(note) : null })
      .returning({ id: studySessions.id });

    if (links.length) {
      await tx
        .insert(resources)
        .values(
          links.map((l) => ({ ...l, userId, topicId: data.topicId, sessionId: session.id })),
        );
    }

    // Topik yang baru dicatat sesinya otomatis jadi "sedang dipelajari"
    const [topic] = await tx
      .select({ status: topics.status })
      .from(topics)
      .where(and(eq(topics.id, data.topicId), eq(topics.userId, userId)));
    await tx
      .update(topics)
      .set({
        updatedAt: new Date(),
        ...(topic?.status === "todo" ? { status: "in_progress" as const } : {}),
      })
      .where(and(eq(topics.id, data.topicId), eq(topics.userId, userId)));
  });

  refresh(data.topicId);
  return { ok: true };
}

/** Edit sesi yang sudah ada: judul, catatan, durasi, tanggal + resource baru */
export async function updateSession(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = sessionSchema.extend({ id }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { id: sessionId, topicId, note, ...data } = parsed.data;

  const links = parseSessionResources(formData);
  if ("error" in links) return { ok: false, error: links.error };

  const oldImages = await sessionNotes(userId, { sessionId });
  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(studySessions)
      .set({ ...data, note: note ? sanitizeNote(note) : null })
      // topicId ikut dicek supaya sesi topik lain tidak bisa diubah lewat form ini
      .where(
        and(
          eq(studySessions.id, sessionId),
          eq(studySessions.topicId, topicId),
          eq(studySessions.userId, userId),
        ),
      )
      .returning({ id: studySessions.id });
    if (!rows.length) return false;

    if (links.length) {
      await tx.insert(resources).values(links.map((l) => ({ ...l, userId, topicId, sessionId })));
    }
    await tx
      .update(topics)
      .set({ updatedAt: new Date() })
      .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
    return true;
  });

  if (!updated) return { ok: false, error: "Sesi tidak ditemukan" };
  // Gambar yang dihapus dari catatan → hapus juga file-nya
  cleanupImagesLater(userId, oldImages);
  refresh(topicId);
  return { ok: true };
}

/**
 * Simpan urutan sesi hasil drag & drop.
 * `orderedIds` = semua ID sesi di topik ini, sesuai urutan baru (atas → bawah).
 */
export async function reorderSessions(topicId: number, orderedIds: number[]): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = z
    .object({ topicId: id, orderedIds: z.array(id).min(1).max(1000) })
    .safeParse({ topicId, orderedIds });
  if (!parsed.success) return { ok: false, error: "Data urutan tidak valid" };
  const ids = parsed.data.orderedIds;
  if (new Set(ids).size !== ids.length) return { ok: false, error: "Data urutan tidak valid" };

  // Pastikan semua ID memang sesi milik user ini di topik ini
  const owned = await db
    .select({ id: studySessions.id })
    .from(studySessions)
    .where(
      and(
        inArray(studySessions.id, ids),
        eq(studySessions.topicId, parsed.data.topicId),
        eq(studySessions.userId, userId),
      ),
    );
  if (owned.length !== ids.length) return { ok: false, error: "Sesi tidak ditemukan" };

  // Satu UPDATE untuk semua baris: position = urutan di array
  const cases = sql.join(
    // ::int wajib — tanpa cast, Postgres menganggap parameter sebagai text
    ids.map((sid, i) => sql`when ${sid}::int then ${i}::int`),
    sql` `,
  );
  await db
    .update(studySessions)
    .set({ position: sql`case ${studySessions.id} ${cases} end` })
    .where(and(inArray(studySessions.id, ids), eq(studySessions.userId, userId)));

  refresh(parsed.data.topicId);
  return { ok: true };
}

export async function deleteSession(formData: FormData) {
  const userId = await requireUser();
  const { id: sessionId, topicId } = parse(z.object({ id, topicId: id }), formData);
  const images = await sessionNotes(userId, { sessionId });
  await db
    .delete(studySessions)
    .where(and(eq(studySessions.id, sessionId), eq(studySessions.userId, userId)));
  cleanupImagesLater(userId, images);
  refresh(topicId);
}

// ---------- Resource ----------

export async function toggleResource(formData: FormData) {
  const userId = await requireUser();
  const { id: resourceId, topicId, done } = parse(
    z.object({ id, topicId: id, done: z.enum(["true", "false"]) }),
    formData,
  );
  await db
    .update(resources)
    .set({ done: done === "true" })
    .where(and(eq(resources.id, resourceId), eq(resources.userId, userId)));
  refresh(topicId);
}

export async function deleteResource(formData: FormData) {
  const userId = await requireUser();
  const { id: resourceId, topicId } = parse(z.object({ id, topicId: id }), formData);
  await db
    .delete(resources)
    .where(and(eq(resources.id, resourceId), eq(resources.userId, userId)));
  refresh(topicId);
}
