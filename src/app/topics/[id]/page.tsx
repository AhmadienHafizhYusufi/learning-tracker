import Link from "next/link";
import { notFound } from "next/navigation";
import {
  deleteResource,
  toggleResource,
} from "@/app/actions";
import type { Resource } from "@/db/schema";
import { DeleteTopicButton } from "@/components/delete-topic-button";
import { FloatingLogSessionButton } from "@/components/floating-log-session-button";
import { ConfirmButton } from "@/components/form-controls";
import { NoteContent } from "@/components/note-content";
import { ShareTopic } from "@/components/share-topic";
import { SortableSessionList } from "@/components/sortable-session-list";
import { StatusBadge } from "@/components/status-badge";
import { TableOfContents, type TocItem } from "@/components/table-of-contents";
import { TopicForm } from "@/components/topic-form";
import { extractNoteHeadings, headingId } from "@/lib/headings";
import { formatMinutes, hostOf, RESOURCE_LABEL, safeHref } from "@/lib/format";
import { getTopic } from "@/lib/queries";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function TopicDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const topicId = Number(id);
  if (!Number.isInteger(topicId) || topicId <= 0) notFound();

  const userId = await requirePageUser();
  // Topik milik user lain → 404 (sama seperti topik yang tidak ada)
  const data = await getTopic(userId, topicId);
  if (!data) notFound();
  const {
    topic,
    categoryCrumbs,
    categories,
    sessions,
    unattachedResources,
    resourceCount,
    resourceDone,
    totalMinutes,
  } = data;

  // Daftar isi: Topik → Log sesi belajar → tiap sesi → H1 di catatan sesi itu
  const toc: TocItem[] = [
    { id: "topik", label: topic.title, level: 0 },
    { id: "log-sesi", label: "Log sesi belajar", level: 0 },
    ...sessions.flatMap((s): TocItem[] => [
      { id: `sesi-${s.id}`, label: s.title ?? "Tanpa judul", level: 1 },
      ...extractNoteHeadings(s.note).map(
        (text, i): TocItem => ({ id: headingId(s.id, i), label: text, level: 2 }),
      ),
    ]),
  ];

  return (
    <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
      <aside className="lg:pt-10">
        <TableOfContents items={toc} />
      </aside>

    <div className="space-y-6 pb-16">
      <nav aria-label="Breadcrumb topik" className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        <Link href="/categories" className="hover:text-ink">
          Semua kategori
        </Link>
        {categoryCrumbs.length > 0 ? (
          categoryCrumbs.map((c) => (
            <span key={c.id} className="inline-flex items-center gap-1.5">
              <span aria-hidden>/</span>
              <Link href={`/categories/${c.id}`} className="hover:text-ink">
                {c.name}
              </Link>
            </span>
          ))
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden>/</span>
            <Link href="/categories/uncategorized" className="hover:text-ink">
              Tanpa kategori
            </Link>
          </span>
        )}
      </nav>

      {/* Header */}
      <section id="topik" className="card overflow-hidden">
        {topic.thumbnailUrl && (
          <a
            href={topic.thumbnailUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block border-b border-line bg-paper"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={topic.thumbnailUrl}
              alt={`Thumbnail ${topic.title}`}
              className="max-h-64 w-full object-cover"
            />
          </a>
        )}

        <div className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={topic.status} />
                {topic.categoryId && topic.category && (
                  <Link
                    href={`/categories/${topic.categoryId}`}
                    className="text-xs text-muted hover:text-accent hover:underline"
                  >
                    {topic.category}
                  </Link>
                )}
              </div>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight">{topic.title}</h1>
              {topic.description && (
                <div className="mt-2 max-w-prose text-muted">
                  <NoteContent html={topic.description} />
                </div>
              )}
            </div>
            <dl className="grid grid-cols-3 gap-6 text-right">
              <Metric label="Waktu" value={formatMinutes(totalMinutes)} />
              <Metric label="Sesi" value={`${sessions.length}`} />
              <Metric label="Resource" value={`${resourceDone}/${resourceCount}`} />
            </dl>
          </div>

          <ShareTopic topicId={topic.id} initialPublic={topic.isPublic} initialPublicId={topic.publicId} />

          <details className="group mt-4 border-t border-line pt-4">
            <summary className="cursor-pointer list-none text-sm text-muted hover:text-ink">
              <span className="group-open:hidden">✎ Edit topik</span>
              <span className="hidden group-open:inline">× Tutup edit</span>
            </summary>
            <div className="mt-4">
              <TopicForm topic={topic} categories={categories} />
            </div>
            <div className="mt-3 text-right">
              <DeleteTopicButton
                variant="link"
                goToList
                topic={{ id: topic.id, title: topic.title, sessionCount: sessions.length, resourceCount }}
              />
            </div>
          </details>
        </div>
      </section>

      {/* Log sesi belajar (termasuk resource tiap sesi) */}
      <section id="log-sesi" className="card p-5">
        <h2 className="mb-4 font-semibold">Log sesi belajar</h2>

        {sessions.length ? (
          <SortableSessionList
            topicId={topic.id}
            entries={sessions.map((s) => ({
              session: {
                id: s.id,
                title: s.title,
                note: s.note,
                durationMinutes: s.durationMinutes,
                date: s.date,
              },
              // Dirender di server, lalu diteruskan ke komponen client sebagai ReactNode
              content: (
                <>
                  {s.note && (
                    <div className="mt-3">
                      <NoteContent html={s.note} sessionId={s.id} />
                    </div>
                  )}
                  {s.resources.length > 0 && (
                    <ResourceList
                      resources={s.resources}
                      topicId={topic.id}
                      className="mt-3 border-t border-line pt-2"
                    />
                  )}
                </>
              ),
            }))}
          />
        ) : (
          <p className="text-sm text-muted">
            Belum ada sesi untuk topik ini. Klik tombol + di kanan bawah untuk mencatat sesi pertamamu.
          </p>
        )}

        {unattachedResources.length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <h3 className="label">Resource lain (sebelum ada sesi)</h3>
            <ResourceList resources={unattachedResources} topicId={topic.id} />
          </div>
        )}
      </section>
    </div>
      <FloatingLogSessionButton topicId={topic.id} topicTitle={topic.title} />
    </div>
  );
}

function ResourceList({
  resources,
  topicId,
  className = "",
}: {
  resources: Resource[];
  topicId: number;
  className?: string;
}) {
  return (
    <ul className={className}>
      {resources.map((r) => (
        <li key={r.id} className="group/r flex items-center gap-3 py-1.5">
          <form action={toggleResource}>
            <input type="hidden" name="id" value={r.id} />
            <input type="hidden" name="topicId" value={topicId} />
            <input type="hidden" name="done" value={String(!r.done)} />
            <button
              type="submit"
              aria-label={r.done ? "Tandai belum selesai" : "Tandai selesai"}
              className={`grid size-5 place-items-center rounded border text-[11px] transition ${
                r.done ? "border-accent bg-accent text-card" : "border-line hover:border-accent"
              }`}
            >
              {r.done ? "✓" : ""}
            </button>
          </form>
          <a
            href={safeHref(r.url)}
            target="_blank"
            rel="noopener noreferrer"
            className={`min-w-0 flex-1 ${r.done ? "text-muted line-through decoration-line" : ""}`}
          >
            <span className="text-sm hover:text-accent">{r.title}</span>
            <span className="ml-2 text-xs text-muted">
              {RESOURCE_LABEL[r.type]} · {hostOf(r.url)}
            </span>
          </a>
          <form action={deleteResource} className="transition sm:opacity-0 sm:group-hover/r:opacity-100 sm:focus-within:opacity-100">
            <input type="hidden" name="id" value={r.id} />
            <input type="hidden" name="topicId" value={topicId} />
            <ConfirmButton message="Hapus resource ini?">✕</ConfirmButton>
          </form>
        </li>
      ))}
    </ul>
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
