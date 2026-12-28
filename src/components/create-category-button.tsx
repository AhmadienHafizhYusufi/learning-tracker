"use client";

import { useId, useRef } from "react";
import type { CategoryOption } from "@/lib/queries";
import { CategoryForm } from "./category-form";

/**
 * "+ Kategori baru" / "+ Sub kategori baru" button that opens the category creation form
 * inside a floating `<dialog>` modal.
 */
export function CreateCategoryButton({
  parentOptions = [],
  defaultParentId = null,
  parentName,
  buttonLabel,
}: {
  parentOptions?: CategoryOption[];
  defaultParentId?: number | null;
  parentName?: string;
  buttonLabel?: string;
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

  const isSub = Boolean(parentName || defaultParentId !== null);

  return (
    <>
      <button type="button" onClick={open} className="btn-primary">
        {buttonLabel ?? (isSub ? "+ Sub kategori baru" : "+ Kategori baru")}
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
                {isSub ? "Tambah sub kategori" : "Tambah kategori baru"}
              </h2>
              {parentName && (
                <p className="mt-0.5 truncate text-xs text-muted">di dalam “{parentName}”</p>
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

          <CategoryForm
            parentOptions={parentOptions}
            defaultParentId={defaultParentId}
            submitLabel={isSub ? "Simpan sub kategori" : "Simpan kategori"}
            onSuccess={close}
            onCancel={close}
          />
        </div>
      </dialog>
    </>
  );
}
