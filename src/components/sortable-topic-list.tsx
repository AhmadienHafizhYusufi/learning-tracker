"use client";

import Link from "next/link";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useState, useTransition } from "react";
import { reorderTopics, setTopicCategory, setTopicStatus } from "@/app/actions";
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
 * Vertically sortable topic list used inside `/categories/[id]` (categories & subcategories)
 * and `/categories/uncategorized`. Supports dragging via handle ⠿ (mouse, touch press-and-hold,
 * or keyboard Space + Up/Down) when viewing the unfiltered "Semua" list.
 */
export function SortableTopicList({
  categoryId,
  topics,
  categories = [],
  reorderEnabled = true,
  emptyMessage,
}: {
  categoryId: number | null;
  topics: TopicWithStats[];
  categories?: CategoryOption[];
  /** Disabled while a status filter is active so hidden topics are not unexpectedly reordered. */
  reorderEnabled?: boolean;
  emptyMessage: string;
}) {
  const serverOrder = topics.map((t) => t.id);
  const [order, setOrder] = useState(serverOrder);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  // Keep client order synchronized whenever server data changes (create, delete, or category move).
  const serverKey = serverOrder.join(",");
  useEffect(() => {
    setOrder(serverKey ? serverKey.split(",").map(Number) : []);
  }, [serverKey]);

  const byId = new Map(topics.map((t) => [t.id, t]));
  const visible = order.filter((id) => byId.has(id));

  const sensors = useSensors(
    // Require 5px pointer movement so regular clicks on the handle do not start a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Touch devices require a 200ms hold so page scrolling stays natural.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (!visible.length) {
    return <div className="card p-8 text-center text-sm text-muted">{emptyMessage}</div>;
  }

  const canDrag = reorderEnabled && visible.length > 1;
  const categoryOptions = [
    { value: "", label: "Tanpa kategori" },
    ...categories.map((c) => ({ value: String(c.id), label: c.pathLabel })),
  ];

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!canDrag || !over || active.id === over.id) return;
    const previous = visible;
    const next = arrayMove(
      visible,
      visible.indexOf(Number(active.id)),
      visible.indexOf(Number(over.id)),
    );
    setOrder(next);
    setError(null);
    startSaving(async () => {
      let message: string | null = null;
      try {
        const res = await reorderTopics(categoryId, next);
        if (!res.ok) message = res.error;
      } catch {
        message = "Gagal menyimpan urutan topik. Coba lagi.";
      }
      if (message) {
        setOrder(previous);
        setError(message);
      }
    });
  }

  return (
    <div>
      {(visible.length > 1 || saving || error) && (
        <div className="mb-2 flex h-5 items-center justify-between text-xs text-muted">
          <span>
            {canDrag
              ? "Drag ⠿ ke atas atau ke bawah untuk mengatur urutan topik"
              : !reorderEnabled && visible.length > 1
                ? "Pilih filter “Semua” untuk menggeser urutan topik"
                : ""}
          </span>
          {saving && <span>Menyimpan urutan…</span>}
          {error && (
            <span role="alert" className="text-danger">
              {error}
            </span>
          )}
        </div>
      )}

      <DndContext
        // Deterministic ID keeps dnd-kit aria attributes identical between server and client.
        id={`topik-dnd-${categoryId ?? "uncategorized"}`}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "Tekan Spasi untuk mengangkat topik. Gunakan panah atas/bawah untuk memindahkan, Spasi untuk menaruh, Escape untuk batal.",
          },
        }}
      >
        <SortableContext items={visible} strategy={verticalListSortingStrategy}>
          <ol className="card divide-y divide-line">
            {visible.map((id) => {
              const topic = byId.get(id)!;
              return (
                <SortableTopicRow
                  key={id}
                  topic={topic}
                  canDrag={canDrag}
                  showCategorySelect={categories.length > 0}
                  categoryOptions={categoryOptions}
                />
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function SortableTopicRow({
  topic: t,
  canDrag,
  showCategorySelect,
  categoryOptions,
}: {
  topic: TopicWithStats;
  canDrag: boolean;
  showCategorySelect: boolean;
  categoryOptions: { value: string; label: string }[];
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: t.id, disabled: !canDrag });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 p-4 ${
        isDragging ? "relative z-10 rounded-lg bg-card shadow-lg ring-2 ring-accent/40" : ""
      }`}
    >
      {canDrag && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Pindahkan topik "${t.title}"`}
          title="Drag untuk memindahkan (atau fokus + Spasi, lalu panah atas/bawah)"
          className={`-ml-1.5 grid h-7 w-5 shrink-0 touch-none place-items-center rounded text-muted transition hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-accent ${
            isDragging ? "cursor-grabbing text-accent" : "cursor-grab"
          }`}
        >
          <GripIcon />
        </button>
      )}

      <Link href={`/topics/${t.id}`} className="group flex min-w-0 flex-1 basis-56 items-center gap-3">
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
        {showCategorySelect && (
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
  );
}

function GripIcon() {
  return (
    <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden>
      <circle cx="2.5" cy="3" r="1.4" />
      <circle cx="7.5" cy="3" r="1.4" />
      <circle cx="2.5" cy="8" r="1.4" />
      <circle cx="7.5" cy="8" r="1.4" />
      <circle cx="2.5" cy="13" r="1.4" />
      <circle cx="7.5" cy="13" r="1.4" />
    </svg>
  );
}
