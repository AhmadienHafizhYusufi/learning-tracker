import Link from "next/link";
import { createTopic } from "@/app/actions";
import type { TopicStatus } from "@/db/schema";
import { topicStatus } from "@/db/schema";
import { SubmitButton } from "@/components/form-controls";
import { TopicFields } from "@/components/topic-fields";
import { TopicList } from "@/components/topic-list";
import { STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import { getCategories, getTopicsWithStats } from "@/lib/queries";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Direct all-topics view retained for bookmarks and cross-category filtering,
 * while the primary navigation tab routes users through `/categories`.
 */
export default async function TopicsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; categoryId?: string }>;
}) {
  const sp = await searchParams;
  const status = (topicStatus.enumValues as readonly string[]).includes(sp.status ?? "")
    ? (sp.status as TopicStatus)
    : undefined;

  const userId = await requirePageUser();
  const [all, categories] = await Promise.all([getTopicsWithStats(userId), getCategories(userId)]);
  const parsedCategoryId = sp.categoryId ? Number(sp.categoryId) : undefined;
  const categoryId =
    parsedCategoryId && categories.some((c) => c.id === parsedCategoryId)
      ? parsedCategoryId
      : undefined;

  const filtered = all
    .filter((t) => !status || t.status === status)
    .filter((t) => !categoryId || t.categoryId === categoryId)
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));

  const countBy = (s?: TopicStatus) => (s ? all.filter((t) => t.status === s).length : all.length);
  const href = (next: { status?: string; categoryId?: number }) => {
    const p = new URLSearchParams();
    const st = "status" in next ? next.status : status;
    const ct = "categoryId" in next ? next.categoryId : categoryId;
    if (st) p.set("status", st);
    if (ct) p.set("categoryId", String(ct));
    const q = p.toString();
    return q ? `/topics?${q}` : "/topics";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/categories" className="text-xs text-muted hover:text-ink">
            ← Semua kategori
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Semua topik</h1>
          <p className="text-sm text-muted">
            {countBy("done")} dari {countBy()} topik selesai
          </p>
        </div>
        <a href="#new" className="btn-primary">
          + Topik baru
        </a>
      </div>

      {/* Filter status & kategori */}
      <div className="flex flex-wrap gap-2">
        {[undefined, ...STATUS_ORDER].map((s) => {
          const active = status === s;
          return (
            <Link
              key={s ?? "all"}
              href={href({ status: s })}
              className={`rounded-full border px-3 py-1 text-sm transition ${
                active ? "border-ink bg-ink text-paper" : "border-line text-muted hover:text-ink"
              }`}
            >
              {s ? STATUS_LABEL[s] : "Semua"} <span className="num opacity-70">{countBy(s)}</span>
            </Link>
          );
        })}
        {categories.length > 0 && <span className="mx-1 self-center text-line">|</span>}
        {categories.map((c) => (
          <Link
            key={c.id}
            href={href({ categoryId: categoryId === c.id ? undefined : c.id })}
            className={`rounded-full border px-3 py-1 text-sm transition ${
              categoryId === c.id ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"
            }`}
          >
            {c.name}
          </Link>
        ))}
      </div>

      <TopicList
        topics={filtered}
        showCategory
        emptyMessage={
          all.length ? "Tidak ada topik dengan filter ini." : "Belum ada topik. Tambahkan topik pertamamu di bawah."
        }
      />

      <section id="new" className="card scroll-mt-20 p-5">
        <h2 className="mb-4 font-semibold">Tambah topik baru</h2>
        <form action={createTopic} className="grid gap-3 sm:grid-cols-2">
          <TopicFields categories={categories} defaultCategoryId={categoryId ?? null} />
          <div className="sm:col-span-2">
            <SubmitButton>Simpan topik</SubmitButton>
          </div>
        </form>
      </section>
    </div>
  );
}
