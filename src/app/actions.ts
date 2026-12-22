"use server";

import { randomBytes } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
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
import { deleteUnusedImages, extractImageUrls } from "@/lib/image-cleanup";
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

const optionalText = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const id = z.coerce.number().int().positive();

// Accepts an empty select option (""), null, or undefined as "no category" (null),
// while rejecting non-numeric or non-positive values when a value is supplied.
const optionalId = z
  .union([z.literal(""), z.undefined(), z.null(), id])
  .transform((v) => (typeof v === "number" ? v : null));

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
  description: z
    .string()
    .trim()
    .max(500, "Deskripsi maksimal 500 karakter")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
});

/**
 * Create a new category owned by the signed-in user.
 * Returns ActionResult instead of throwing so client forms can render inline validation
 * and duplicate-name errors without triggering the route error boundary.
 */
export async function createCategory(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = categorySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const { name, description } = parsed.data;
  // Enforce case-insensitive uniqueness per user so "Frontend" and "frontend" cannot coexist.
  const [duplicate] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.userId, userId), sql`lower(${categories.name}) = lower(${name})`));
  if (duplicate) return { ok: false, error: "Kategori dengan nama ini sudah ada" };

  try {
    await db.insert(categories).values({ userId, name, description: description ?? null });
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "Kategori dengan nama ini sudah ada" };
    throw err;
  }

  refresh();
  return { ok: true };
}

/**
 * Rename or update the description of an existing category owned by the signed-in user.
 * Synchronizes the legacy `topics.category` column inside the same transaction so any
 * external SQL inspection stays consistent with `categories.name`.
 */
export async function updateCategory(formData: FormData): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = categorySchema.extend({ id }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const { id: categoryId, name, description } = parsed.data;
  // Check duplicates against other categories owned by the same user, allowing casing-only edits on self.
  const [duplicate] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.userId, userId),
        ne(categories.id, categoryId),
        sql`lower(${categories.name}) = lower(${name})`,
      ),
    );
  if (duplicate) return { ok: false, error: "Kategori dengan nama ini sudah ada" };

  try {
    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(categories)
        .set({ name, description: description ?? null, updatedAt: new Date() })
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
    if (isUniqueViolation(err)) return { ok: false, error: "Kategori dengan nama ini sudah ada" };
    throw err;
  }

  refresh();
  return { ok: true };
}

/**
 * Delete a category owned by the signed-in user without deleting its topics.
 * The `topics.category_id` FK uses ON DELETE SET NULL, so assigned topics safely move
 * into "Tanpa kategori"; we also clear the legacy `topics.category` column inside the transaction.
 */
export async function deleteCategory(categoryId: number, goToList = false): Promise<ActionResult> {
  const userId = await requireUser();
  const parsed = id.safeParse(categoryId);
  if (!parsed.success) return { ok: false, error: "Kategori tidak valid" };

  const deleted = await db.transaction(async (tx) => {
    await tx
      .update(topics)
      .set({ category: null })
      .where(and(eq(topics.categoryId, parsed.data), eq(topics.userId, userId)));

    return tx
      .delete(categories)
      .where(and(eq(categories.id, parsed.data), eq(categories.userId, userId)))
      .returning({ id: categories.id });
  });

  if (!deleted.length) return { ok: false, error: "Kategori tidak ditemukan atau sudah dihapus" };

  refresh();
  if (goToList) redirect("/categories");
  return { ok: true };
}

// ---------- Topik ----------

const topicSchema = z.object({
  title: z.string().trim().min(1, "Judul topik wajib diisi").max(200),
  categoryId: optionalId,
  description: optionalText,
  status: z.enum(topicStatus.enumValues).default("todo"),
});

export async function createTopic(formData: FormData) {
  const userId = await requireUser();
  const { categoryId, ...data } = parse(topicSchema, formData);

  // Verify category ownership before linking so a forged form cannot attach another user's category.
  const ownedCategory = categoryId !== null ? await findOwnedCategory(userId, categoryId) : null;
  if (categoryId !== null && !ownedCategory) {
    throw new Error("Kategori tidak ditemukan");
  }

  const [row] = await db
    .insert(topics)
    .values({
      ...data,
      userId,
      categoryId: ownedCategory?.id ?? null,
      category: ownedCategory?.name ?? null,
      completedAt: data.status === "done" ? new Date() : null,
    })
    .returning({ id: topics.id });
  refresh();
  redirect(`/topics/${row.id}`);
}

export async function updateTopic(formData: FormData) {
  const userId = await requireUser();
  const { id: topicId, categoryId, ...data } = parse(topicSchema.extend({ id }), formData);

  const ownedCategory = categoryId !== null ? await findOwnedCategory(userId, categoryId) : null;
  if (categoryId !== null && !ownedCategory) {
    throw new Error("Kategori tidak ditemukan");
  }

  await db
    .update(topics)
    .set({
      ...data,
      categoryId: ownedCategory?.id ?? null,
      category: ownedCategory?.name ?? null,
      updatedAt: new Date(),
      completedAt: data.status === "done" ? new Date() : null,
    })
    .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
  refresh(topicId);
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
    .returning({ id: topics.id, categoryId: topics.categoryId });
  if (!deleted.length) return { ok: false, error: "Topik tidak ditemukan atau sudah dihapus" };

  cleanupImagesLater(userId, images);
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
    // Sesi baru ditaruh paling atas: posisinya 1 lebih kecil dari posisi terkecil di topik ini
    const [{ minPos }] = await tx
      .select({ minPos: sql<number>`coalesce(min(${studySessions.position}), 0)`.mapWith(Number) })
      .from(studySessions)
      .where(and(eq(studySessions.topicId, data.topicId), eq(studySessions.userId, userId)));

    const [session] = await tx
      .insert(studySessions)
      .values({ ...data, userId, position: minPos - 1, note: note ? sanitizeNote(note) : null })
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
