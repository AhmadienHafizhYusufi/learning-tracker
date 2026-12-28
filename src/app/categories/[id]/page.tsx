import Link from "next/link";
import { notFound } from "next/navigation";
import { AssignTopicsButton } from "@/components/assign-topics-button";
import { CategoryForm } from "@/components/category-form";
import { CreateCategoryButton } from "@/components/create-category-button";
import { CreateTopicButton } from "@/components/create-topic-button";
import { DeleteCategoryButton } from "@/components/delete-category-button";
import { NoteContent } from "@/components/note-content";
import { SortableCategoryList } from "@/components/sortable-category-list";
import { SortableTopicList } from "@/components/sortable-topic-list";
import { topicStatus, type TopicStatus } from "@/db/schema";
import { formatMinutes, STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import { getCategoryDetail } from "@/lib/queries";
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
  const data = await getCategoryDetail(userId, categoryId);
  if (!data) notFound();

  const { category, ancestors, subcategories, topics, assignableTopics, allCategories } = data;
  const percentDone = category.topicCount
    ? Math.round((category.doneCount / category.topicCount) * 100)
    : 0;

  // Exclude this category and all of its descendants from parent options to prevent cycles.
  const excluded = new Set(category.excludedParentIds);
  const editParentOptions = allCategories.filter((opt) => !excluded.has(opt.id));

  // Preserve manual `position ASC` order from the database instead of re-sorting by status.
  const filtered = topics.filter((t) => !status || t.status === status);

  const countBy = (s?: TopicStatus) =>
    s ? topics.filter((t) => t.status === s).length : topics.length;
  const filterHref = (next?: TopicStatus) =>
    next ? `/categories/${category.id}?status=${next}` : `/categories/${category.id}`;

  return (
    <div className="space-y-6">
      {/* Clickable breadcrumb hierarchy: Semua kategori / Parent / ... / Current */}
      <nav aria-label="Breadcrumb kategori" className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        <Link href="/categories" className="hover:text-ink">
          Semua kategori
        </Link>
        {ancestors.map((a) => (
          <span key={a.id} className="inline-flex items-center gap-1.5">
            <span aria-hidden>/</span>
            <Link href={`/categories/${a.id}`} className="hover:text-ink">
              {a.name}
            </Link>
          </span>
        ))}
        <span aria-hidden>/</span>
        <span className="font-medium text-ink">{category.name}</span>
      </nav>

      {/* Category header, optional free-sized image, rich description, and inline edit/delete drawer */}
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
              <Metric label="Selesai" value={`${category.doneCount}/${category.topicCount}`} />
              <Metric label="Waktu" value={formatMinutes(category.totalMinutes)} />
              <Metric label="Sesi" value={`${category.sessionCount}`} />
            </dl>
          </div>

          {category.topicCount > 0 && (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-muted">
                <span>
                  Progres kategori
                  {category.subcategoryCount > 0 && " (termasuk sub kategori)"}
                </span>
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
                  parentId: category.parentId,
                  name: category.name,
                  description: category.description,
                  thumbnailUrl: category.thumbnailUrl,
                }}
                parentOptions={editParentOptions}
              />
            </div>
            <div className="mt-3 text-right">
              <DeleteCategoryButton
                variant="link"
                goToList
                category={{
                  id: category.id,
                  name: category.name,
                  topicCount: category.directTopicCount,
                  subcategoryCount: category.subcategoryCount,
                }}
              />
            </div>
          </details>
        </div>
      </section>

      {/* Subcategories inside this category (sortable vertically) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            Sub kategori
            {subcategories.length > 0 && (
              <span className="num ml-2 text-sm font-normal text-muted">({subcategories.length})</span>
            )}
          </h2>
          <CreateCategoryButton
            parentOptions={allCategories}
            defaultParentId={category.id}
            parentName={category.name}
          />
        </div>

        {subcategories.length > 0 ? (
          <SortableCategoryList
            parentId={category.id}
            categories={subcategories}
            allCategories={allCategories}
          />
        ) : (
          <p className="rounded-lg border border-dashed border-line px-4 py-3 text-sm text-muted">
            Belum ada sub kategori di dalam “{category.name}”.
          </p>
        )}
      </section>

      {/* Direct topics inside this category */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Topik di kategori ini</h2>
          <div className="flex flex-wrap items-center gap-2">
            {assignableTopics.length > 0 && (
              <AssignTopicsButton
                categoryId={category.id}
                categoryName={category.name}
                topics={assignableTopics}
              />
            )}
            <CreateTopicButton
              categories={allCategories}
              defaultCategoryId={category.id}
              categoryName={category.name}
            />
          </div>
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

        <SortableTopicList
          categoryId={category.id}
          topics={filtered}
          categories={allCategories}
          reorderEnabled={!status}
          emptyMessage={
            topics.length
              ? "Tidak ada topik dengan filter status ini."
              : "Belum ada topik di kategori ini. Klik + Topik baru atau Pilih topik untuk menambahkan."
          }
        />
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
