"use client";

import { useId, useRef } from "react";
import type { CategoryOption } from "@/lib/queries";
import { TopicForm } from "./topic-form";

/**
 * "+ Topik baru" button that opens the topic creation form inside a floating `<dialog>` modal
 * instead of jumping to an inline form at the bottom of the page.
 */
export function CreateTopicButton({
  categories,
  defaultCategoryId = null,
  categoryName,
}: {
  categories: CategoryOption[];
  defaultCategoryId?: number | null;
  categoryName?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Track mousedown on the backdrop itself so dragging text selection outside the dialog
  // does not accidentally dismiss the form.
  const backdropDownRef = useRef(false);
  const titleId = useId();

  function open() {
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  return (
    <>
      <button type="button" onClick={open} className="btn-primary">
        + Topik baru
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onMouseDown={(e) => {
          backdropDownRef.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (backdropDownRef.current && e.target === e.currentTarget) close();
          backdropDownRef.current = false;
        }}
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border border-line bg-card p-0 text-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
      >
        <div className="p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="font-semibold">
                Tambah topik baru
              </h2>
              {categoryName && (
                <p className="mt-0.5 truncate text-xs text-muted">di “{categoryName}”</p>
              )}
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Tutup dialog"
              className="grid size-8 shrink-0 place-items-center rounded-md text-muted transition hover:bg-paper hover:text-ink"
            >
              ✕
            </button>
          </div>

          <TopicForm
            categories={categories}
            defaultCategoryId={defaultCategoryId}
            onCancel={close}
          />
        </div>
      </dialog>
    </>
  );
}
