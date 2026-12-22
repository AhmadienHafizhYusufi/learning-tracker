import "server-only";
import { and, asc, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { categories, resources, studySessions, topics, users, type TopicStatus } from "@/db/schema";
import { shiftDate, todayISO } from "./format";
import { noteToText } from "./sanitize";
import { computeStreak, dailyTotals } from "./stats";

/** Agregat per topik: total menit, jumlah sesi, jumlah resource */
// Catatan: nama tabel ditulis eksplisit ("topics"."id") karena Drizzle tidak
// menambahkan prefix tabel pada query satu tabel — tanpa prefix, subquery
// akan membandingkan kolom milik tabelnya sendiri.
// Subquery ini aman tanpa filter user_id karena dikorelasikan ke "topics"."id",
// dan topik yang dipilih sudah difilter per user di query utama.
const topicAggregates = {
  totalMinutes: sql<number>`coalesce((select sum(ss.duration_minutes) from study_sessions ss where ss.topic_id = "topics"."id"), 0)`.mapWith(Number),
  sessionCount: sql<number>`(select count(*) from study_sessions ss where ss.topic_id = "topics"."id")`.mapWith(Number),
  resourceCount: sql<number>`(select count(*) from resources r where r.topic_id = "topics"."id")`.mapWith(Number),
  resourceDone: sql<number>`(select count(*) from resources r where r.topic_id = "topics"."id" and r.done)`.mapWith(Number),
  lastStudied: sql<string | null>`(select max(ss.date)::text from study_sessions ss where ss.topic_id = "topics"."id")`,
};

/**
 * Per-category aggregates computed via correlated subqueries anchored to "categories"."id".
 * Explicitly filtering `t.user_id = "categories"."user_id"` keeps the ownership invariant
 * self-contained inside every subquery even if a join were ever changed later.
 */
const categoryAggregates = {
  topicCount: sql<number>`(select count(*) from topics t where t.category_id = "categories"."id" and t.user_id = "categories"."user_id")`.mapWith(Number),
  doneCount: sql<number>`(select count(*) from topics t where t.category_id = "categories"."id" and t.user_id = "categories"."user_id" and t.status = 'done')`.mapWith(Number),
  inProgressCount: sql<number>`(select count(*) from topics t where t.category_id = "categories"."id" and t.user_id = "categories"."user_id" and t.status = 'in_progress')`.mapWith(Number),
  todoCount: sql<number>`(select count(*) from topics t where t.category_id = "categories"."id" and t.user_id = "categories"."user_id" and t.status = 'todo')`.mapWith(Number),
  totalMinutes: sql<number>`coalesce((select sum(ss.duration_minutes) from study_sessions ss join topics t on t.id = ss.topic_id where t.category_id = "categories"."id" and t.user_id = "categories"."user_id"), 0)`.mapWith(Number),
  sessionCount: sql<number>`(select count(*) from study_sessions ss join topics t on t.id = ss.topic_id where t.category_id = "categories"."id" and t.user_id = "categories"."user_id")`.mapWith(Number),
  lastStudied: sql<string | null>`(select max(ss.date)::text from study_sessions ss join topics t on t.id = ss.topic_id where t.category_id = "categories"."id" and t.user_id = "categories"."user_id")`,
};

/*
 * ATURAN: setiap fungsi di file ini WAJIB menerima `userId` dan memfilter
 * dengan kolom user_id. Jangan pernah membuat query tanpa filter user.
 */

/**
 * Fetch topics owned by `userId` with study aggregates and their live category name.
 * `categoryId: null` filters specifically for uncategorized topics; omitting `categoryId`
 * returns topics across all categories.
 */
export async function getTopicsWithStats(
  userId: number,
  filter?: { status?: TopicStatus; categoryId?: number | null },
) {
  const categoryCondition =
    filter?.categoryId === null
      ? isNull(topics.categoryId)
      : filter?.categoryId !== undefined
        ? eq(topics.categoryId, filter.categoryId)
        : undefined;

  return db
    .select({
      id: topics.id,
      title: topics.title,
      thumbnailUrl: topics.thumbnailUrl,
      categoryId: topics.categoryId,
      // Read the live category name from `categories` so renames propagate everywhere immediately.
      category: categories.name,
      status: topics.status,
      isPublic: topics.isPublic,
      updatedAt: topics.updatedAt,
      ...topicAggregates,
    })
    .from(topics)
    .leftJoin(categories, and(eq(categories.id, topics.categoryId), eq(categories.userId, userId)))
    .where(
      and(
        eq(topics.userId, userId),
        filter?.status ? eq(topics.status, filter.status) : undefined,
        categoryCondition,
      ),
    )
    .orderBy(desc(topics.updatedAt));
}

export type TopicWithStats = Awaited<ReturnType<typeof getTopicsWithStats>>[number];

export async function getAllTopicOptions(userId: number) {
  return db
    .select({ id: topics.id, title: topics.title, status: topics.status })
    .from(topics)
    .where(eq(topics.userId, userId))
    .orderBy(asc(topics.title));
}

/** Lightweight list of the user's categories for dropdown selectors. */
export async function getCategories(userId: number) {
  return db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.userId, userId))
    .orderBy(asc(categories.name));
}

export type CategoryOption = Awaited<ReturnType<typeof getCategories>>[number];

/** Full category list with topic progress counts, total study time, and last studied date. */
export async function getCategoriesWithStats(userId: number) {
  return db
    .select({
      id: categories.id,
      name: categories.name,
      description: categories.description,
      thumbnailUrl: categories.thumbnailUrl,
      createdAt: categories.createdAt,
      updatedAt: categories.updatedAt,
      ...categoryAggregates,
    })
    .from(categories)
    .where(eq(categories.userId, userId))
    .orderBy(asc(categories.name));
}

export type CategoryWithStats = Awaited<ReturnType<typeof getCategoriesWithStats>>[number];

/**
 * Aggregate metrics for topics that do not belong to any category (`category_id IS NULL`).
 * Computed in two small parallel queries so empty-session topics still contribute to topic counts.
 */
export async function getUncategorizedStats(userId: number) {
  const [[topicStats], [sessionStats]] = await Promise.all([
    db
      .select({
        topicCount: sql<number>`count(*)`.mapWith(Number),
        doneCount: sql<number>`count(*) filter (where ${topics.status} = 'done')`.mapWith(Number),
        inProgressCount: sql<number>`count(*) filter (where ${topics.status} = 'in_progress')`.mapWith(Number),
        todoCount: sql<number>`count(*) filter (where ${topics.status} = 'todo')`.mapWith(Number),
      })
      .from(topics)
      .where(and(eq(topics.userId, userId), isNull(topics.categoryId))),
    db
      .select({
        totalMinutes: sql<number>`coalesce(sum(${studySessions.durationMinutes}), 0)`.mapWith(Number),
        sessionCount: sql<number>`count(*)`.mapWith(Number),
        lastStudied: sql<string | null>`max(${studySessions.date})::text`,
      })
      .from(studySessions)
      .innerJoin(topics, eq(topics.id, studySessions.topicId))
      .where(and(eq(studySessions.userId, userId), eq(topics.userId, userId), isNull(topics.categoryId))),
  ]);

  return {
    topicCount: topicStats?.topicCount ?? 0,
    doneCount: topicStats?.doneCount ?? 0,
    inProgressCount: topicStats?.inProgressCount ?? 0,
    todoCount: topicStats?.todoCount ?? 0,
    totalMinutes: sessionStats?.totalMinutes ?? 0,
    sessionCount: sessionStats?.sessionCount ?? 0,
    lastStudied: sessionStats?.lastStudied ?? null,
  };
}

/**
 * Fetch a single category owned by `userId` together with all of its topics and summary totals.
 * Returns `null` when the category does not exist or belongs to another user.
 */
export async function getCategoryDetail(userId: number, categoryId: number) {
  const [category] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)));
  if (!category) return null;

  const categoryTopics = await getTopicsWithStats(userId, { categoryId });
  const totalMinutes = categoryTopics.reduce((sum, t) => sum + t.totalMinutes, 0);
  const sessionCount = categoryTopics.reduce((sum, t) => sum + t.sessionCount, 0);
  const doneCount = categoryTopics.filter((t) => t.status === "done").length;

  return {
    category,
    topics: categoryTopics,
    totalMinutes,
    sessionCount,
    doneCount,
  };
}

export async function getTopic(userId: number, id: number) {
  const [row] = await db
    .select({
      topic: topics,
      categoryName: categories.name,
    })
    .from(topics)
    .leftJoin(categories, and(eq(categories.id, topics.categoryId), eq(categories.userId, userId)))
    .where(and(eq(topics.id, id), eq(topics.userId, userId)));
  if (!row) return null;

  const topic = { ...row.topic, category: row.categoryName };

  const [sessions, links] = await Promise.all([
    db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.topicId, id), eq(studySessions.userId, userId)))
      // Urutan manual (drag & drop) dulu, lalu yang terbaru di atas
      .orderBy(asc(studySessions.position), desc(studySessions.date), desc(studySessions.createdAt)),
    db
      .select()
      .from(resources)
      .where(and(eq(resources.topicId, id), eq(resources.userId, userId)))
      .orderBy(asc(resources.createdAt)),
  ]);

  // Kelompokkan resource per sesi. Resource lama (tanpa sesi) dipisah.
  const bySession = new Map<number, typeof links>();
  const unattached: typeof links = [];
  for (const r of links) {
    if (r.sessionId == null) unattached.push(r);
    else bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  }

  const totalMinutes = sessions.reduce((s, x) => s + x.durationMinutes, 0);
  return {
    topic,
    sessions: sessions.map((s) => ({ ...s, resources: bySession.get(s.id) ?? [] })),
    unattachedResources: unattached,
    resourceCount: links.length,
    resourceDone: links.filter((r) => r.done).length,
    totalMinutes,
  };
}

export async function getDashboard(userId: number) {
  const today = todayISO();
  const from14 = shiftDate(today, -13);

  const [statusCounts, totals, daily, allDates, recent, inProgress] = await Promise.all([
    db
      .select({ status: topics.status, count: sql<number>`count(*)`.mapWith(Number) })
      .from(topics)
      .where(eq(topics.userId, userId))
      .groupBy(topics.status),
    db
      .select({
        totalMinutes: sql<number>`coalesce(sum(${studySessions.durationMinutes}), 0)`.mapWith(Number),
        sessionCount: sql<number>`count(*)`.mapWith(Number),
        weekMinutes: sql<number>`coalesce(sum(${studySessions.durationMinutes}) filter (where ${studySessions.date} >= ${shiftDate(today, -6)}), 0)`.mapWith(Number),
      })
      .from(studySessions)
      .where(eq(studySessions.userId, userId)),
    db
      .select({
        date: sql<string>`${studySessions.date}::text`,
        minutes: sql<number>`sum(${studySessions.durationMinutes})`.mapWith(Number),
      })
      .from(studySessions)
      .where(and(eq(studySessions.userId, userId), gte(studySessions.date, from14)))
      .groupBy(studySessions.date),
    db
      .selectDistinct({ date: sql<string>`${studySessions.date}::text` })
      .from(studySessions)
      .where(eq(studySessions.userId, userId)),
    db
      .select({
        id: studySessions.id,
        title: studySessions.title,
        date: studySessions.date,
        durationMinutes: studySessions.durationMinutes,
        note: studySessions.note,
        topicId: topics.id,
        topicTitle: topics.title,
      })
      .from(studySessions)
      .innerJoin(topics, eq(studySessions.topicId, topics.id))
      .where(eq(studySessions.userId, userId))
      .orderBy(desc(studySessions.date), desc(studySessions.createdAt))
      .limit(6),
    getTopicsWithStats(userId, { status: "in_progress" }),
  ]);

  const count = (s: TopicStatus) => statusCounts.find((r) => r.status === s)?.count ?? 0;
  const totalTopics = statusCounts.reduce((s, r) => s + r.count, 0);
  const done = count("done");

  return {
    today,
    topics: {
      total: totalTopics,
      todo: count("todo"),
      inProgress: count("in_progress"),
      done,
      percentDone: totalTopics ? Math.round((done / totalTopics) * 100) : 0,
    },
    time: totals[0],
    streak: computeStreak(new Set(allDates.map((r) => r.date)), today),
    last14: dailyTotals(daily, today, 14),
    recent: recent.map((r) => ({ ...r, note: noteToText(r.note) })),
    inProgress,
  };
}


/*
 * ---------- Halaman publik (read-only, tanpa login) ----------
 * Pengecualian aturan di atas: dicari lewat publicId acak, BUKAN userId,
 * dan hanya kalau pemiliknya menyalakan "Publik". Hanya kolom yang boleh
 * dilihat orang lain yang diambil — tanpa tanggal, durasi, atau statistik.
 */
export async function getPublicTopic(publicId: string) {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(publicId)) return null;
  const [topic] = await db
    .select({
      id: topics.id,
      userId: topics.userId,
      title: topics.title,
      description: topics.description,
      thumbnailUrl: topics.thumbnailUrl,
      // Join `categories` so renamed or deleted categories reflect on shared pages automatically.
      category: categories.name,
      status: topics.status,
      ownerName: users.name,
      ownerLogin: users.login,
      ownerImage: users.image,
    })
    .from(topics)
    .innerJoin(users, eq(users.id, topics.userId))
    .leftJoin(categories, eq(categories.id, topics.categoryId))
    .where(and(eq(topics.publicId, publicId), eq(topics.isPublic, true)));
  if (!topic) return null;

  const [sessions, links] = await Promise.all([
    db
      .select({ id: studySessions.id, title: studySessions.title, note: studySessions.note })
      .from(studySessions)
      .where(and(eq(studySessions.topicId, topic.id), eq(studySessions.userId, topic.userId)))
      .orderBy(asc(studySessions.position), desc(studySessions.date), desc(studySessions.createdAt)),
    db
      .select({ id: resources.id, sessionId: resources.sessionId, title: resources.title, url: resources.url, type: resources.type })
      .from(resources)
      .where(and(eq(resources.topicId, topic.id), eq(resources.userId, topic.userId)))
      .orderBy(asc(resources.createdAt)),
  ]);

  const bySession = new Map<number, typeof links>();
  const unattached: typeof links = [];
  for (const r of links) {
    if (r.sessionId == null) unattached.push(r);
    else bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  }

  return {
    topic,
    sessions: sessions.map((s) => ({ ...s, resources: bySession.get(s.id) ?? [] })),
    unattachedResources: unattached,
    resourceCount: links.length,
  };
}
