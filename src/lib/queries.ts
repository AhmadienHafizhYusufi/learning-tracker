import "server-only";
import { and, asc, desc, eq, gte, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  resources,
  studySessions,
  topics,
  users,
  type Category,
  type TopicStatus,
} from "@/db/schema";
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

/*
 * ATURAN: setiap fungsi di file ini WAJIB menerima `userId` dan memfilter
 * dengan kolom user_id. Jangan pernah membuat query tanpa filter user.
 */

export type CategoryOption = {
  id: number;
  name: string;
  parentId: number | null;
  /** Full hierarchical path for dropdown selectors (e.g. "Frontend / React"). */
  pathLabel: string;
  depth: number;
};

export type CategoryCrumb = {
  id: number;
  name: string;
};

export type CategoryWithStats = {
  id: number;
  parentId: number | null;
  name: string;
  description: string | null;
  /** Plain-text snippet stripped from HTML description for compact category cards. */
  preview: string | null;
  thumbnailUrl: string | null;
  position: number;
  createdAt: Date;
  updatedAt: Date;
  /** Rolled-up topic counts across this category and all nested subcategories. */
  topicCount: number;
  doneCount: number;
  inProgressCount: number;
  todoCount: number;
  /** Topics directly assigned to this category (excluding descendants). */
  directTopicCount: number;
  /** Direct child subcategory count. */
  subcategoryCount: number;
  /** Rolled-up study minutes and session count across this category and descendants. */
  totalMinutes: number;
  sessionCount: number;
  lastStudied: string | null;
  /** IDs of this category and all its descendants (excluded from parent selector to prevent cycles). */
  excludedParentIds: number[];
};

type DirectStats = {
  topicCount: number;
  doneCount: number;
  inProgressCount: number;
  todoCount: number;
  totalMinutes: number;
  sessionCount: number;
  lastStudied: string | null;
};

const EMPTY_DIRECT: DirectStats = {
  topicCount: 0,
  doneCount: 0,
  inProgressCount: 0,
  todoCount: 0,
  totalMinutes: 0,
  sessionCount: 0,
  lastStudied: null,
};

/**
 * Load the user's entire category hierarchy plus direct per-category topic/session stats
 * in three small parallel queries, then compute tree order, ancestor paths, cycle guards,
 * and rolled-up descendant stats in memory (O(N) with zero recursive SQL complexity).
 */
async function loadCategoryTree(userId: number) {
  const [rows, topicRows, sessionRows] = await Promise.all([
    db
      .select()
      .from(categories)
      .where(eq(categories.userId, userId))
      // Respect manual drag-and-drop position first, falling back to alphabetical name for ties.
      .orderBy(asc(categories.position), asc(categories.name), asc(categories.id)),
    db
      .select({
        categoryId: topics.categoryId,
        topicCount: sql<number>`count(*)`.mapWith(Number),
        doneCount: sql<number>`count(*) filter (where ${topics.status} = 'done')`.mapWith(Number),
        inProgressCount: sql<number>`count(*) filter (where ${topics.status} = 'in_progress')`.mapWith(Number),
        todoCount: sql<number>`count(*) filter (where ${topics.status} = 'todo')`.mapWith(Number),
      })
      .from(topics)
      .where(and(eq(topics.userId, userId), isNotNull(topics.categoryId)))
      .groupBy(topics.categoryId),
    db
      .select({
        categoryId: topics.categoryId,
        totalMinutes: sql<number>`coalesce(sum(${studySessions.durationMinutes}), 0)`.mapWith(Number),
        sessionCount: sql<number>`count(*)`.mapWith(Number),
        lastStudied: sql<string | null>`max(${studySessions.date})::text`,
      })
      .from(studySessions)
      .innerJoin(topics, eq(topics.id, studySessions.topicId))
      .where(and(eq(studySessions.userId, userId), eq(topics.userId, userId), isNotNull(topics.categoryId)))
      .groupBy(topics.categoryId),
  ]);

  const byId = new Map<number, Category>(rows.map((c) => [c.id, c]));
  const childrenOf = new Map<number | null, Category[]>();
  for (const row of rows) {
    // Normalize orphaned parent references to root so no category can disappear from the UI.
    const parentKey = row.parentId !== null && byId.has(row.parentId) ? row.parentId : null;
    const list = childrenOf.get(parentKey);
    if (list) list.push(row);
    else childrenOf.set(parentKey, [row]);
  }

  const directByCat = new Map<number, DirectStats>();
  for (const t of topicRows) {
    if (t.categoryId == null) continue;
    directByCat.set(t.categoryId, {
      ...EMPTY_DIRECT,
      topicCount: t.topicCount,
      doneCount: t.doneCount,
      inProgressCount: t.inProgressCount,
      todoCount: t.todoCount,
    });
  }
  for (const s of sessionRows) {
    if (s.categoryId == null) continue;
    const cur = directByCat.get(s.categoryId) ?? { ...EMPTY_DIRECT };
    directByCat.set(s.categoryId, {
      ...cur,
      totalMinutes: s.totalMinutes,
      sessionCount: s.sessionCount,
      lastStudied: s.lastStudied,
    });
  }

  const rollupMemo = new Map<number, DirectStats>();
  function getRolledUp(catId: number, visiting = new Set<number>()): DirectStats {
    const cached = rollupMemo.get(catId);
    if (cached) return cached;
    if (visiting.has(catId)) return EMPTY_DIRECT; // Defensive cycle guard.
    visiting.add(catId);

    const own = directByCat.get(catId) ?? EMPTY_DIRECT;
    let topicCount = own.topicCount;
    let doneCount = own.doneCount;
    let inProgressCount = own.inProgressCount;
    let todoCount = own.todoCount;
    let totalMinutes = own.totalMinutes;
    let sessionCount = own.sessionCount;
    let lastStudied = own.lastStudied;

    for (const child of childrenOf.get(catId) ?? []) {
      const sub = getRolledUp(child.id, visiting);
      topicCount += sub.topicCount;
      doneCount += sub.doneCount;
      inProgressCount += sub.inProgressCount;
      todoCount += sub.todoCount;
      totalMinutes += sub.totalMinutes;
      sessionCount += sub.sessionCount;
      // ISO dates (YYYY-MM-DD) compare identically lexicographically and chronologically.
      if (sub.lastStudied && (!lastStudied || sub.lastStudied > lastStudied)) {
        lastStudied = sub.lastStudied;
      }
    }

    const result: DirectStats = {
      topicCount,
      doneCount,
      inProgressCount,
      todoCount,
      totalMinutes,
      sessionCount,
      lastStudied,
    };
    rollupMemo.set(catId, result);
    return result;
  }

  function getExcludedParentIds(catId: number, visited = new Set<number>()): number[] {
    if (visited.has(catId)) return [];
    visited.add(catId);
    const out = [catId];
    for (const child of childrenOf.get(catId) ?? []) {
      out.push(...getExcludedParentIds(child.id, visited));
    }
    return out;
  }

  /** Ordered ancestor chain from root down to `catId`'s parent (excluding `catId` itself). */
  function getAncestors(catId: number): CategoryCrumb[] {
    const chain: CategoryCrumb[] = [];
    const seen = new Set<number>([catId]);
    let cur = byId.get(catId)?.parentId ?? null;
    while (cur !== null && !seen.has(cur)) {
      seen.add(cur);
      const node = byId.get(cur);
      if (!node) break;
      chain.unshift({ id: node.id, name: node.name });
      cur = node.parentId;
    }
    return chain;
  }

  // DFS pre-order traversal produces hierarchical dropdown options matching manual sort order.
  const options: CategoryOption[] = [];
  const walked = new Set<number>();
  function walk(parentId: number | null, prefix: string, depth: number) {
    for (const child of childrenOf.get(parentId) ?? []) {
      if (walked.has(child.id)) continue;
      walked.add(child.id);
      const pathLabel = prefix ? `${prefix} / ${child.name}` : child.name;
      options.push({ id: child.id, name: child.name, parentId: child.parentId, pathLabel, depth });
      walk(child.id, pathLabel, depth + 1);
    }
  }
  walk(null, "", 0);

  function toCategoryWithStats(cat: Category): CategoryWithStats {
    const own = directByCat.get(cat.id) ?? EMPTY_DIRECT;
    const rolled = getRolledUp(cat.id);
    return {
      id: cat.id,
      parentId: cat.parentId,
      name: cat.name,
      description: cat.description,
      preview: noteToText(cat.description),
      thumbnailUrl: cat.thumbnailUrl,
      position: cat.position,
      createdAt: cat.createdAt,
      updatedAt: cat.updatedAt,
      topicCount: rolled.topicCount,
      doneCount: rolled.doneCount,
      inProgressCount: rolled.inProgressCount,
      todoCount: rolled.todoCount,
      directTopicCount: own.topicCount,
      subcategoryCount: (childrenOf.get(cat.id) ?? []).length,
      totalMinutes: rolled.totalMinutes,
      sessionCount: rolled.sessionCount,
      lastStudied: rolled.lastStudied,
      excludedParentIds: getExcludedParentIds(cat.id),
    };
  }

  return {
    rows,
    byId,
    childrenOf,
    options,
    getAncestors,
    getRolledUp,
    getExcludedParentIds,
    toCategoryWithStats,
  };
}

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
      position: topics.position,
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
    // Respect manual drag-and-drop position inside a category first, then newest updated.
    .orderBy(asc(topics.position), desc(topics.updatedAt), asc(topics.id));
}

export type TopicWithStats = Awaited<ReturnType<typeof getTopicsWithStats>>[number];

export async function getAllTopicOptions(userId: number) {
  return db
    .select({ id: topics.id, title: topics.title, status: topics.status })
    .from(topics)
    .where(eq(topics.userId, userId))
    .orderBy(asc(topics.title));
}

/** Hierarchical list of the user's categories for dropdown selectors, ordered by manual position. */
export async function getCategories(userId: number): Promise<CategoryOption[]> {
  const tree = await loadCategoryTree(userId);
  return tree.options;
}

/**
 * Fetch sibling categories under `parentId` (default `null` = top-level categories)
 * ordered by manual position, with rolled-up stats across nested subcategories.
 */
export async function getCategoriesWithStats(userId: number, parentId: number | null = null) {
  const tree = await loadCategoryTree(userId);
  const siblings = (tree.childrenOf.get(parentId) ?? []).map(tree.toCategoryWithStats);
  return {
    categories: siblings,
    allCategories: tree.options,
    totalCategories: tree.rows.length,
  };
}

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

export type AssignableTopic = {
  id: number;
  title: string;
  status: TopicStatus;
  categoryId: number | null;
  /** Full hierarchical path of the topic's current category, or null if uncategorized. */
  categoryPath: string | null;
};

/**
 * Fetch a single category owned by `userId` together with its breadcrumb ancestors,
 * direct subcategories (with rolled-up stats), direct topics, and existing topics from
 * other categories / uncategorized that can be bulk-assigned into this category.
 * Returns `null` when the category does not exist or belongs to another user.
 */
export async function getCategoryDetail(userId: number, categoryId: number) {
  const [tree, directTopics, otherTopics] = await Promise.all([
    loadCategoryTree(userId),
    getTopicsWithStats(userId, { categoryId }),
    db
      .select({
        id: topics.id,
        title: topics.title,
        status: topics.status,
        categoryId: topics.categoryId,
      })
      .from(topics)
      .where(
        and(
          eq(topics.userId, userId),
          or(isNull(topics.categoryId), ne(topics.categoryId, categoryId)),
        ),
      )
      .orderBy(asc(topics.title)),
  ]);

  const rawCategory = tree.byId.get(categoryId);
  if (!rawCategory) return null;

  const category = tree.toCategoryWithStats(rawCategory);
  const ancestors = tree.getAncestors(categoryId);
  const subcategories = (tree.childrenOf.get(categoryId) ?? []).map(tree.toCategoryWithStats);
  const pathByCatId = new Map(tree.options.map((o) => [o.id, o.pathLabel]));

  // Put uncategorized topics first so users can quickly organize loose topics into this category.
  const assignableTopics: AssignableTopic[] = otherTopics
    .map((t) => ({
      ...t,
      categoryPath: t.categoryId !== null ? (pathByCatId.get(t.categoryId) ?? null) : null,
    }))
    .sort((a, b) => Number(a.categoryId !== null) - Number(b.categoryId !== null));

  return {
    category,
    ancestors,
    subcategories,
    topics: directTopics,
    assignableTopics,
    allCategories: tree.options,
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

  const [sessions, links, tree] = await Promise.all([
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
    loadCategoryTree(userId),
  ]);

  // Build full clickable breadcrumb trail for this topic's category (ancestors + own category).
  const categoryCrumbs: CategoryCrumb[] =
    topic.categoryId && tree.byId.has(topic.categoryId)
      ? [
          ...tree.getAncestors(topic.categoryId),
          { id: topic.categoryId, name: tree.byId.get(topic.categoryId)!.name },
        ]
      : [];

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
    categoryCrumbs,
    categories: tree.options,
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
