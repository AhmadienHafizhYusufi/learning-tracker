"use client";

import { useId, useRef, useState, useTransition } from "react";
import { deleteCategory } from "@/app/actions";

/**
 * Delete category button + confirmation dialog.
 * Explicitly reassures the user that deleting a category keeps all topics and subcategories
 * intact: direct topics move to "Tanpa kategori", and child subcategories move up one level.
 * `goToList` is used on `/categories/[id]` so the server redirects back to the parent or `/categories`.
 */
export function DeleteCategoryButton({
  category,
  variant = "icon",
  goToList = false,
}: {
  category: { id: number; name: string; topicCount: number; subcategoryCount?: number };
  variant?: "icon" | "link";
  goToList?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const titleId = useId();
  const descId = useId();

  function open() {
    setError(null);
    dialogRef.current?.showModal();
  }

  function close() {
    if (!pending) dialogRef.current?.close();
  }

  function confirmDelete() {
    setError(null);
    startTransition(async () => {
      let message: string | null = null;
      try {
        // When `goToList` is true, Next.js `redirect()` terminates the action before returning a value.
        const res = await deleteCategory(category.id, goToList);
        if (res && !res.ok) message = res.error;
      } catch {
        message = "Gagal menghapus kategori. Coba lagi.";
      }
      if (message) {
        setError(message);
        return;
      }
      dialogRef.current?.close();
    });
  }

  const subCount = category.subcategoryCount ?? 0;

  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          onClick={open}
          aria-label={`Hapus kategori ${category.name}`}
          title="Hapus kategori"
          className="grid size-8 place-items-center rounded-md text-muted transition hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:outline-danger"
        >
          <TrashIcon />
        </button>
      ) : (
        <button type="button" onClick={open} className="text-xs text-danger hover:underline">
          Hapus kategori
        </button>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        onCancel={(e) => {
          // Prevent Esc from closing the dialog mid-request so error states stay visible.
          if (pending) e.preventDefault();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-card p-0 text-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
      >
        <div className="p-5">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-danger/10 text-danger">
              <TrashIcon />
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="font-semibold">
                Hapus kategori?
              </h2>
              <div id={descId} className="mt-1 space-y-2 text-sm text-muted">
                <p>
                  Kategori <strong className="font-medium break-words text-ink">“{category.name}”</strong> akan
                  dihapus.
                </p>
                {category.topicCount > 0 && (
                  <p>
                    {category.topicCount} topik langsung di dalamnya{" "}
                    <strong className="font-medium text-ink">tidak</strong> ikut terhapus — semuanya akan
                    dipindahkan ke <em>Tanpa kategori</em>.
                  </p>
                )}
                {subCount > 0 && (
                  <p>
                    {subCount} sub kategori di dalamnya{" "}
                    <strong className="font-medium text-ink">tidak</strong> ikut terhapus — semuanya akan
                    naik satu tingkat.
                  </p>
                )}
                {category.topicCount === 0 && subCount === 0 && (
                  <p>Kategori ini belum memiliki topik atau sub kategori.</p>
                )}
              </div>
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 rounded-b-xl border-t border-line bg-paper/60 px-5 py-3">
          {/* Default focus on Cancel prevents accidental deletion when pressing Enter. */}
          <button type="button" autoFocus onClick={close} disabled={pending} className="btn-ghost">
            Batal
          </button>
          <button
            type="button"
            onClick={confirmDelete}
            disabled={pending}
            className="inline-flex items-center justify-center rounded-lg bg-danger px-3.5 py-2 text-sm font-medium text-card transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? "Menghapus…" : "Hapus kategori"}
          </button>
        </div>
      </dialog>
    </>
  );
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <path d="M2.5 4h11M6.5 4V2.75h3V4M4 4l.7 9.1a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4M6.75 6.75v4.5M9.25 6.75v4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
