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
import { reorderCategories } from "@/app/actions";
import { formatDate, formatMinutes } from "@/lib/format";
import type { CategoryOption, CategoryWithStats } from "@/lib/queries";
import { DeleteCategoryButton } from "./delete-category-button";
import { EditCategoryButton } from "./edit-category-button";

/**
 * Vertically sortable list of sibling categories (either top-level categories on `/categories`
 * or subcategories inside `/categories/[id]`). Matches `SortableSessionList` ergonomics:
 * drag handle ⠿ with mouse, touch press-and-hold, or keyboard Space + Up/Down arrows.
 */
export function SortableCategoryList({
  parentId,
  categories,
  allCategories,
}: {
  parentId: number | null;
  categories: CategoryWithStats[];
  allCategories: CategoryOption[];
}) {
  const serverOrder = categories.map((c) => c.id);
  const [order, setOrder] = useState(serverOrder);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  // Keep client order synchronized whenever server data changes (create, delete, or reparent).
  const serverKey = serverOrder.join(",");
  useEffect(() => {
    setOrder(serverKey ? serverKey.split(",").map(Number) : []);
  }, [serverKey]);

  const byId = new Map(categories.map((c) => [c.id, c]));
  // Filter out deleted/moved IDs immediately before the sync effect commits.
  const visible = order.filter((id) => byId.has(id));

  const sensors = useSensors(
    // Require 5px pointer movement so normal clicks on the handle never trigger a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Touch devices require a 200ms hold so vertical page scrolling stays smooth.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const previous = visible;
    const next = arrayMove(
      visible,
      visible.indexOf(Number(active.id)),
      visible.indexOf(Number(over.id)),
    );
    // Apply optimistic reorder immediately, rolling back if the server rejects or fails.
    setOrder(next);
    setError(null);
    startSaving(async () => {
      let message: string | null = null;
      try {
        const res = await reorderCategories(parentId, next);
        if (!res.ok) message = res.error;
      } catch {
        message = "Gagal menyimpan urutan kategori. Coba lagi.";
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
          <span>{visible.length > 1 ? "Drag ⠿ ke atas atau ke bawah untuk mengatur urutan" : ""}</span>
          {saving && <span>Menyimpan urutan…</span>}
          {error && (
            <span role="alert" className="text-danger">
              {error}
            </span>
          )}
        </div>
      )}

      <DndContext
        // Deterministic ID prevents server/client hydration mismatches on dnd-kit aria attributes.
        id={`kategori-dnd-${parentId ?? "root"}`}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "Tekan Spasi untuk mengangkat kategori. Gunakan panah atas/bawah untuk memindahkan, Spasi untuk menaruh, Escape untuk batal.",
          },
        }}
      >
        <SortableContext items={visible} strategy={verticalListSortingStrategy}>
          <ol className="space-y-3">
            {visible.map((id) => {
              const cat = byId.get(id)!;
              // Exclude this category and its descendants from its own parent dropdown to prevent cycles.
              const excluded = new Set(cat.excludedParentIds);
              const parentOptions = allCategories.filter((opt) => !excluded.has(opt.id));
              return (
                <SortableCategoryCard
                  key={id}
                  category={cat}
                  parentOptions={parentOptions}
                  canDrag={visible.length > 1}
                />
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function SortableCategoryCard({
  category: c,
  parentOptions,
  canDrag,
}: {
  category: CategoryWithStats;
  parentOptions: CategoryOption[];
  canDrag: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: c.id });

  const percentDone = c.topicCount ? Math.round((c.doneCount / c.topicCount) * 100) : 0;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`card overflow-hidden transition ${
        isDragging ? "z-10 border-accent shadow-lg ring-2 ring-accent/30" : "hover:border-accent/50"
      }`}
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

      <div className="p-5">
        <div className="flex items-start gap-2">
          {canDrag && (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              aria-label={`Pindahkan kategori "${c.name}"`}
              title="Drag untuk memindahkan (atau fokus + Spasi, lalu panah atas/bawah)"
              className={`-ml-1.5 mt-0.5 grid h-7 w-5 shrink-0 touch-none place-items-center rounded text-muted transition hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-accent ${
                isDragging ? "cursor-grabbing text-accent" : "cursor-grab"
              }`}
            >
              <GripIcon />
            </button>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <Link href={`/categories/${c.id}`} className="group min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-base font-semibold group-hover:text-accent">
                    {c.name}
                  </h2>
                  {c.subcategoryCount > 0 && (
                    <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line">
                      {c.subcategoryCount} sub kategori
                    </span>
                  )}
                </div>
                {c.preview && (
                  <p className="mt-1 line-clamp-2 text-xs text-muted">{c.preview}</p>
                )}
              </Link>

              {/* Keep edit/delete controls outside the Link so clicking actions never triggers navigation. */}
              <div className="flex shrink-0 items-center gap-0.5">
                <EditCategoryButton
                  category={{
                    id: c.id,
                    parentId: c.parentId,
                    name: c.name,
                    description: c.description,
                    thumbnailUrl: c.thumbnailUrl,
                  }}
                  parentOptions={parentOptions}
                />
                <DeleteCategoryButton
                  category={{
                    id: c.id,
                    name: c.name,
                    topicCount: c.directTopicCount,
                    subcategoryCount: c.subcategoryCount,
                  }}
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
        </div>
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
