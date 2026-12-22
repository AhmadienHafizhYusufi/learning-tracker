import Link from "next/link";
import { CategoryForm } from "@/components/category-form";
import { DeleteCategoryButton } from "@/components/delete-category-button";
import { EditCategoryButton } from "@/components/edit-category-button";
import { formatDate, formatMinutes } from "@/lib/format";
import { getCategoriesWithStats, getUncategorizedStats } from "@/lib/queries";
import { noteToText } from "@/lib/sanitize";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CategoriesPage() {
  const userId = await requirePageUser();
  const [categoryList, uncategorized] = await Promise.all([
    getCategoriesWithStats(userId),
    getUncategorizedStats(userId),
  ]);

  const totalTopics =
    categoryList.reduce((sum, c) => sum + c.topicCount, 0) + uncategorized.topicCount;
  const doneTopics =
    categoryList.reduce((sum, c) => sum + c.doneCount, 0) + uncategorized.doneCount;
  const hasAny = categoryList.length > 0 || uncategorized.topicCount > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Kategori belajar</h1>
          <p className="text-sm text-muted">
            {categoryList.length} kategori · {doneTopics} dari {totalTopics} topik selesai
          </p>
        </div>
        <a href="#new-category" className="btn-primary">
          + Kategori baru
        </a>
      </div>

      {hasAny ? (
        // `items-start` lets cards with free-sized images size naturally without stretching adjacent cards.
        <div className="grid items-start gap-4 sm:grid-cols-2">
          {categoryList.map((c) => {
            const percentDone = c.topicCount ? Math.round((c.doneCount / c.topicCount) * 100) : 0;
            // Strip rich-text HTML tags for the compact 2-line card preview.
            const preview = noteToText(c.description);
            return (
              <article
                key={c.id}
                className="card flex flex-col justify-between overflow-hidden transition hover:border-accent/50"
              >
                {c.thumbnailUrl && (
                  <Link href={`/categories/${c.id}`} className="block border-b border-line bg-paper p-3">
                    {/* Render at natural aspect ratio without cropping (free-sized image). */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={c.thumbnailUrl}
                      alt={`Gambar ${c.name}`}
                      loading="lazy"
                      decoding="async"
                      className="mx-auto block h-auto max-w-full rounded-md"
                    />
                  </Link>
                )}

                <div className="flex flex-1 flex-col justify-between p-5">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/categories/${c.id}`} className="group min-w-0 flex-1">
                      <h2 className="truncate text-base font-semibold group-hover:text-accent">
                        {c.name}
                      </h2>
                      {preview && (
                        <p className="mt-1 line-clamp-2 text-xs text-muted">{preview}</p>
                      )}
                    </Link>
                    {/* Keep edit/delete controls outside the Link so clicking actions never triggers navigation. */}
                    <div className="flex shrink-0 items-center gap-0.5">
                      <EditCategoryButton
                        category={{
                          id: c.id,
                          name: c.name,
                          description: c.description,
                          thumbnailUrl: c.thumbnailUrl,
                        }}
                      />
                      <DeleteCategoryButton
                        category={{ id: c.id, name: c.name, topicCount: c.topicCount }}
                      />
                    </div>
                  </div>

                  <Link href={`/categories/${c.id}`} className="mt-4 block space-y-2.5">
                    <div>
                      <div className="mb-1 flex items-baseline justify-between text-xs">
                        <span className="text-muted">
                          {c.topicCount > 0
                            ? `${c.doneCount}/${c.topicCount} topik selesai`
                            : "Belum ada topik"}
                        </span>
                        {c.topicCount > 0 && <span className="num text-accent">{percentDone}%</span>}
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-line">
                        <div
                          className="h-full rounded-full bg-accent transition-all"
                          style={{ width: `${percentDone}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      {c.inProgressCount > 0 && (
                        <span className="text-warm">{c.inProgressCount} sedang dipelajari</span>
                      )}
                      <span className="num">{formatMinutes(c.totalMinutes)}</span>
                      <span>{c.sessionCount} sesi</span>
                      {c.lastStudied && (
                        <span>terakhir {formatDate(c.lastStudied, { year: undefined })}</span>
                      )}
                    </div>
                  </Link>
                </div>
              </article>
            );
          })}

          {/* Surface uncategorized topics only when at least one exists so nothing becomes orphaned. */}
          {uncategorized.topicCount > 0 && (
            <Link
              href="/categories/uncategorized"
              className="group card flex flex-col justify-between border-dashed p-5 transition hover:border-accent/50"
            >
              <div>
                <h2 className="text-base font-semibold text-muted group-hover:text-accent">
                  Tanpa kategori
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Topik yang belum dimasukkan ke kategori mana pun.
                </p>
              </div>
              <div className="mt-4 space-y-2.5">
                <div className="flex items-baseline justify-between text-xs text-muted">
                  <span>
                    {uncategorized.doneCount}/{uncategorized.topicCount} topik selesai
                  </span>
                  <span className="num">
                    {Math.round((uncategorized.doneCount / uncategorized.topicCount) * 100)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{
                      width: `${Math.round((uncategorized.doneCount / uncategorized.topicCount) * 100)}%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  {uncategorized.inProgressCount > 0 && (
                    <span className="text-warm">{uncategorized.inProgressCount} sedang dipelajari</span>
                  )}
                  <span className="num">{formatMinutes(uncategorized.totalMinutes)}</span>
                  <span>{uncategorized.sessionCount} sesi</span>
                  {uncategorized.lastStudied && (
                    <span>terakhir {formatDate(uncategorized.lastStudied, { year: undefined })}</span>
                  )}
                </div>
              </div>
            </Link>
          )}
        </div>
      ) : (
        <div className="card p-8 text-center text-sm text-muted">
          Belum ada kategori. Buat kategori pertamamu di bawah untuk mulai mengelompokkan topik belajar.
        </div>
      )}

      <section id="new-category" className="card scroll-mt-20 p-5">
        <h2 className="mb-4 font-semibold">Tambah kategori baru</h2>
        <CategoryForm />
      </section>
    </div>
  );
}
