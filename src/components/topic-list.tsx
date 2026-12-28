import Link from "next/link";
import { setTopicCategory, setTopicStatus } from "@/app/actions";
import type { TopicStatus } from "@/db/schema";
import { DeleteTopicButton } from "@/components/delete-topic-button";
import { AutoSubmitSelect } from "@/components/form-controls";
import { formatDate, formatMinutes, STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import type { CategoryOption, TopicWithStats } from "@/lib/queries";

const STATUS_SELECT: Record<TopicStatus, string> = {
  todo: "bg-line/70 text-muted",
  in_progress: "bg-warm-soft text-warm",
  done: "bg-accent-soft text-accent",
};

/**
 * Shared topic list card used by category detail pages, the uncategorized page,
 * and the direct `/topics` listing. Each row displays an optional thumbnail alongside
 * study stats, an inline category/subcategory move selector, status selector, and delete button.
 */
export function TopicList({
  topics,
  categories = [],
  showCategory = false,
  emptyMessage,
}: {
  topics: TopicWithStats[];
  /** When supplied, renders an inline dropdown on every row to move the topic to any category or subcategory. */
  categories?: CategoryOption[];
  showCategory?: boolean;
  emptyMessage: string;
}) {
  if (!topics.length) {
    return <div className="card p-8 text-center text-sm text-muted">{emptyMessage}</div>;
  }

  const categoryOptions = [
    { value: "", label: "Tanpa kategori" },
    ...categories.map((c) => ({ value: String(c.id), label: c.pathLabel })),
  ];

  return (
    <ul className="card divide-y divide-line">
      {topics.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
          <Link href={`/topics/${t.id}`} className="group flex min-w-0 flex-1 basis-60 items-center gap-3">
            {t.thumbnailUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={t.thumbnailUrl}
                alt={`Thumbnail ${t.title}`}
                loading="lazy"
                decoding="async"
                className="h-12 w-16 shrink-0 rounded-md border border-line bg-paper object-cover"
              />
            )}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate font-medium group-hover:text-accent">{t.title}</span>
                {t.isPublic && (
                  <span
                    title="Bisa dilihat orang lain lewat link"
                    className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent"
                  >
                    Publik
                  </span>
                )}
              </span>
              <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                {showCategory && t.category && <span>{t.category}</span>}
                <span className="num">{formatMinutes(t.totalMinutes)}</span>
                <span>{t.sessionCount} sesi</span>
                {t.resourceCount > 0 && (
                  <span>
                    {t.resourceDone}/{t.resourceCount} resource
                  </span>
                )}
                {t.lastStudied && <span>terakhir {formatDate(t.lastStudied, { year: undefined })}</span>}
              </span>
            </span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {categories.length > 0 && (
              <form action={setTopicCategory}>
                <input type="hidden" name="id" value={t.id} />
                <AutoSubmitSelect
                  key={`cat-${t.id}-${t.categoryId ?? "none"}`}
                  name="categoryId"
                  ariaLabel={`Pindahkan kategori ${t.title}`}
                  defaultValue={t.categoryId !== null ? String(t.categoryId) : ""}
                  className="max-w-44 cursor-pointer truncate rounded-full border border-line bg-paper py-1 pr-6 pl-2.5 text-xs text-muted outline-none transition hover:text-ink focus:border-accent focus:ring-2 focus:ring-accent/20"
                  options={categoryOptions}
                />
              </form>
            )}
            <form action={setTopicStatus}>
              <input type="hidden" name="id" value={t.id} />
              <AutoSubmitSelect
                key={`status-${t.id}-${t.status}`}
                name="status"
                ariaLabel={`Ubah status ${t.title}`}
                defaultValue={t.status}
                className={`cursor-pointer rounded-full border-0 py-1 pr-7 pl-3 text-xs font-medium outline-none focus:ring-2 focus:ring-accent/30 ${STATUS_SELECT[t.status]}`}
                options={STATUS_ORDER.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
              />
            </form>
            <DeleteTopicButton topic={t} />
          </div>
        </li>
      ))}
    </ul>
  );
}
