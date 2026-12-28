"use client";

import { useId, useRef, useState } from "react";
import type { CategoryOption } from "@/lib/queries";
import { CategoryForm } from "./category-form";

/**
 * Icon button on category cards that opens a native `<dialog>` to edit a category's
 * name, parent category, free-sized image, and rich-text description in place.
 */
export function EditCategoryButton({
  category,
  parentOptions = [],
}: {
  category: {
    id: number;
    parentId: number | null;
    name: string;
    description: string | null;
    thumbnailUrl: string | null;
  };
  parentOptions?: CategoryOption[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropDownRef = useRef(false);
  // Incrementing `openSeq` remounts CategoryForm on every open so discarded edits never linger.
  const [openSeq, setOpenSeq] = useState(0);
  const titleId = useId();

  function open() {
    setOpenSeq((n) => n + 1);
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label={`Edit kategori ${category.name}`}
        title="Edit kategori"
        className="grid size-8 place-items-center rounded-md text-muted transition hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <EditIcon />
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
              Edit kategori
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
          <CategoryForm
            key={`${category.id}-${openSeq}`}
            category={category}
            parentOptions={parentOptions}
            onSuccess={close}
            onCancel={close}
          />
        </div>
      </dialog>
    </>
  );
}

function EditIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <path d="M11.5 2.5a1.8 1.8 0 0 1 2.5 2.5L5.5 13.5 2 14.25l.75-3.5L11.5 2.5Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
