import Link from "next/link";
import { notFound } from "next/navigation";
import { CategoryForm } from "@/components/category-form";
import { DeleteCategoryButton } from "@/components/delete-category-button";
import { NoteContent } from "@/components/note-content";
import { TopicForm } from "@/components/topic-form";
import { TopicList } from "@/components/topic-list";
import { topicStatus, type TopicStatus } from "@/db/schema";
import { formatMinutes, STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import { getCategories, getCategoryDetail } from "@/lib/queries";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CategoryDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { id } = await params;
  const categoryId = Number(id);
  if (!Number.isInteger(categoryId) || categoryId <= 0) notFound();

  const sp = await searchParams;
  const status = (topicStatus.enumValues as readonly string[]).includes(sp.status ?? "")
    ? (sp.status as TopicStatus)
    : undefined;

  const userId = await requirePageUser();
  // Categories belonging to another user return null -> 404, matching `/topics/[id]` isolation.
  const [data, allCategories] = await Promise.all([
    getCategoryDetail(userId, categoryId),
    getCategories(userId),
  ]);
  if (!data) notFound();

  const { category, topics, totalMinutes, sessionCount, doneCount } = data;
  const percentDone = topics.length ? Math.round((doneCount / topics.length) * 100) : 0;

  const filtered = topics
    .filter((t) => !status || t.status === status)
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));

  const countBy = (s?: TopicStatus) =>
    s ? topics.filter((t) => t.status === s).length : topics.length;
  const filterHref = (next?: TopicStatus) =>
    next ? `/categories/${category.id}?status=${next}` : `/categories/${category.id}`;

  return (
    <div className="space-y-6">
      <Link href="/categories" className="inline-block text-sm text-muted hover:text-ink">
        ← Semua kategori
      </Link>

      {/* Category header, optional cover thumbnail, rich description, and inline edit/delete drawer */}
      <section className="card overflow-hidden">
        {category.thumbnailUrl && (
          <a
            href={category.thumbnailUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block border-b border-line bg-paper p-4"
          >
            {/* Render at natural aspect ratio without cropping (free-sized image). */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={category.thumbnailUrl}
              alt={`Gambar ${category.name}`}
              className="mx-auto block h-auto max-w-full rounded-md"
            />
          </a>
        )}

        <div className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-semibold tracking-tight">{category.name}</h1>
              {category.description && (
                <div className="mt-2 max-w-prose text-muted">
                  <NoteContent html={category.description} />
                </div>
              )}
            </div>
            <dl className="grid grid-cols-3 gap-6 text-right">
              <Metric label="Selesai" value={`${doneCount}/${topics.length}`} />
              <Metric label="Waktu" value={formatMinutes(totalMinutes)} />
              <Metric label="Sesi" value={`${sessionCount}`} />
            </dl>
          </div>

          {topics.length > 0 && (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-muted">
                <span>Progres kategori</span>
                <span className="num text-accent">{percentDone}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-accent" style={{ width: `${percentDone}%` }} />
              </div>
            </div>
          )}

          <details className="group mt-4 border-t border-line pt-4">
            <summary className="cursor-pointer list-none text-sm text-muted hover:text-ink">
              <span className="group-open:hidden">✎ Edit kategori</span>
              <span className="hidden group-open:inline">× Tutup edit</span>
            </summary>
            <div className="mt-4">
              <CategoryForm
                category={{
                  id: category.id,
                  name: category.name,
                  description: category.description,
                  thumbnailUrl: category.thumbnailUrl,
                }}
              />
            </div>
            <div className="mt-3 text-right">
              <DeleteCategoryButton
                variant="link"
                goToList
                category={{ id: category.id, name: category.name, topicCount: topics.length }}
              />
            </div>
          </details>
        </div>
      </section>

      {/* Topics inside this category */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Topik di kategori ini</h2>
          <a href="#new-topic" className="btn-primary">
            + Topik baru
          </a>
        </div>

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
              : "Belum ada topik di kategori ini. Tambahkan topik pertamamu di bawah."
          }
        />
      </div>

      {/* Add topic pre-assigned to this category */}
      <section id="new-topic" className="card scroll-mt-20 p-5">
        <h2 className="mb-4 font-semibold">Tambah topik di “{category.name}”</h2>
        <TopicForm categories={allCategories} defaultCategoryId={category.id} />
      </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num text-lg font-semibold">{value}</dd>
    </div>
  );
}
