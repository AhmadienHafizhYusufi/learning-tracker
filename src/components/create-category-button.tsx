"use client";

import { useId, useRef } from "react";
import { CategoryForm } from "./category-form";

/**
 * "+ Kategori baru" button that opens the category creation form inside a floating `<dialog>` modal
 * instead of jumping to an inline form at the bottom of the page.
 */
export function CreateCategoryButton() {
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
        + Kategori baru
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
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id={titleId} className="font-semibold">
              Tambah kategori baru
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label="Tutup dialog"
              className="grid size-8 shrink-0 place-items-center rounded-md text-muted transition hover:bg-paper hover:text-ink"
            >
              ✕
            </button>
          </div>

          <CategoryForm onSuccess={close} onCancel={close} />
        </div>
      </dialog>
    </>
  );
}
