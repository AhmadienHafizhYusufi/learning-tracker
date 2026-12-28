import Link from "next/link";
import { CreateCategoryButton } from "@/components/create-category-button";
import { SortableCategoryList } from "@/components/sortable-category-list";
import { formatDate, formatMinutes } from "@/lib/format";
import { getCategoriesWithStats, getUncategorizedStats } from "@/lib/queries";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CategoriesPage() {
  const userId = await requirePageUser();
  const [{ categories: rootCategories, allCategories, totalCategories }, uncategorized] =
    await Promise.all([getCategoriesWithStats(userId, null), getUncategorizedStats(userId)]);

  // Root categories already roll up topics from all nested subcategories, so summing root
  // categories + uncategorized counts every topic owned by the user exactly once.
  const totalTopics =
    rootCategories.reduce((sum, c) => sum + c.topicCount, 0) + uncategorized.topicCount;
  const doneTopics =
    rootCategories.reduce((sum, c) => sum + c.doneCount, 0) + uncategorized.doneCount;
  const hasAny = rootCategories.length > 0 || uncategorized.topicCount > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Kategori belajar</h1>
          <p className="text-sm text-muted">
            {totalCategories} kategori · {doneTopics} dari {totalTopics} topik selesai
          </p>
        </div>
        <CreateCategoryButton parentOptions={allCategories} />
      </div>

      {hasAny ? (
        <div className="space-y-4">
          {rootCategories.length > 0 && (
            <SortableCategoryList
              parentId={null}
              categories={rootCategories}
              allCategories={allCategories}
            />
          )}

          {/* Surface uncategorized topics below the sortable list so nothing becomes orphaned. */}
          {uncategorized.topicCount > 0 && (
            <Link
              href="/categories/uncategorized"
              className="group card block border-dashed p-5 transition hover:border-accent/50"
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
          Belum ada kategori. Klik tombol + Kategori baru untuk mulai mengelompokkan topik belajar.
        </div>
      )}
    </div>
  );
}
