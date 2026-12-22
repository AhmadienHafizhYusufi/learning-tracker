import Link from "next/link";
import { createTopic } from "@/app/actions";
import { SubmitButton } from "@/components/form-controls";
import { TopicFields } from "@/components/topic-fields";
import { TopicList } from "@/components/topic-list";
import { topicStatus, type TopicStatus } from "@/db/schema";
import { formatMinutes, STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import { getCategories, getTopicsWithStats, getUncategorizedStats } from "@/lib/queries";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Dedicated view for topics whose `categoryId` is null (e.g., pre-existing topics
 * without a category or topics left behind after their category was deleted).
 */
export default async function UncategorizedTopicsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const sp = await searchParams;
  const status = (topicStatus.enumValues as readonly string[]).includes(sp.status ?? "")
    ? (sp.status as TopicStatus)
    : undefined;

  const userId = await requirePageUser();
  const [topics, stats, allCategories] = await Promise.all([
    getTopicsWithStats(userId, { categoryId: null }),
    getUncategorizedStats(userId),
    getCategories(userId),
  ]);

  const filtered = topics
    .filter((t) => !status || t.status === status)
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));

  const countBy = (s?: TopicStatus) =>
    s ? topics.filter((t) => t.status === s).length : topics.length;
  const filterHref = (next?: TopicStatus) =>
    next ? `/categories/uncategorized?status=${next}` : "/categories/uncategorized";

  return (
    <div className="space-y-6">
      <Link href="/categories" className="inline-block text-sm text-muted hover:text-ink">
        ← Semua kategori
      </Link>

      <section className="card border-dashed p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">Tanpa kategori</h1>
            <p className="mt-1 max-w-prose text-sm text-muted">
              Topik yang belum masuk kategori mana pun. Buka topik lalu pilih Edit topik untuk
              memindahkannya ke kategori tertentu.
            </p>
          </div>
          <dl className="grid grid-cols-3 gap-6 text-right">
            <div>
              <dt className="text-xs text-muted">Selesai</dt>
              <dd className="num text-lg font-semibold">
                {stats.doneCount}/{stats.topicCount}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Waktu</dt>
              <dd className="num text-lg font-semibold">{formatMinutes(stats.totalMinutes)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Sesi</dt>
              <dd className="num text-lg font-semibold">{stats.sessionCount}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        {[undefined, ...STATUS_ORDER].map((s) => {
          const active = status === s;
          return (
            <Link
              key={s ?? "all"}
              href={filterHref(s)}
              className={`rounded-full border px-3 py-1 text-sm transition ${
                active ? "border-ink bg-ink text-paper" : "border-line text-muted hover:text-ink"
              }`}
            >
              {s ? STATUS_LABEL[s] : "Semua"} <span className="num opacity-70">{countBy(s)}</span>
            </Link>
          );
        })}
      </div>

      <TopicList
        topics={filtered}
        emptyMessage={
          topics.length
            ? "Tidak ada topik dengan filter status ini."
            : "Semua topikmu sudah punya kategori."
        }
      />

      <section id="new-topic" className="card scroll-mt-20 p-5">
        <h2 className="mb-4 font-semibold">Tambah topik baru</h2>
        <form action={createTopic} className="grid gap-3 sm:grid-cols-2">
          <TopicFields categories={allCategories} defaultCategoryId={null} />
          <div className="sm:col-span-2">
            <SubmitButton>Simpan topik</SubmitButton>
          </div>
        </form>
      </section>
    </div>
  );
}
