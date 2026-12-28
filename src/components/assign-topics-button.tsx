"use client";

import { useId, useMemo, useRef, useState, useTransition } from "react";
import { assignTopicsToCategory } from "@/app/actions";
import { STATUS_LABEL } from "@/lib/format";
import type { AssignableTopic } from "@/lib/queries";

/**
 * "Pilih topik" button + searchable checklist modal on `/categories/[id]`.
 * Lets users pick existing topics (from "Tanpa kategori" or other categories/subcategories)
 * and move them into the current category or subcategory in one action.
 */
export function AssignTopicsButton({
  categoryId,
  categoryName,
  topics,
}: {
  categoryId: number;
  categoryName: string;
  topics: AssignableTopic[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropDownRef = useRef(false);
  const titleId = useId();
  const searchId = useId();

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return topics;
    return topics.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.categoryPath ?? "tanpa kategori").toLowerCase().includes(q),
    );
  }, [query, topics]);

  function open() {
    setError(null);
    setQuery("");
    setSelected(new Set());
    dialogRef.current?.showModal();
  }

  function close() {
    if (!pending) dialogRef.current?.close();
  }

  function toggle(topicId: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  }

  function handleAssign() {
    if (selected.size === 0) return;
    setError(null);
    const ids = [...selected];
    startTransition(async () => {
      try {
        const res = await assignTopicsToCategory(categoryId, ids);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setSelected(new Set());
        setQuery("");
        dialogRef.current?.close();
      } catch {
        setError("Gagal memindahkan topik. Coba lagi.");
      }
    });
  }

  return (
    <>
      <button type="button" onClick={open} className="btn-ghost">
        Pilih topik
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
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-xl border border-line bg-card p-0 text-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
      >
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line p-5 pb-4">
            <div className="min-w-0">
              <h2 id={titleId} className="font-semibold">
                Pilih topik yang sudah ada
              </h2>
              <p className="mt-0.5 truncate text-xs text-muted">
                Masukkan ke “{categoryName}”
              </p>
            </div>
            <button
              type="button"
              onClick={close}
              disabled={pending}
              aria-label="Tutup dialog"
              className="grid size-8 shrink-0 place-items-center rounded-md text-muted transition hover:bg-paper hover:text-ink"
            >
              ✕
            </button>
          </div>

          <div className="border-b border-line px-5 py-3">
            <label htmlFor={searchId} className="sr-only">
              Cari topik
            </label>
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari judul topik atau kategori asal…"
              className="input"
            />
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3">
            {filtered.length > 0 ? (
              <ul className="divide-y divide-line">
                {filtered.map((t) => {
                  const checked = selected.has(t.id);
                  return (
                    <li key={t.id}>
                      <label className="flex cursor-pointer items-start gap-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(t.id)}
                          disabled={pending}
                          className="mt-0.5 size-4 rounded border-line accent-accent"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{t.title}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                            <span>{t.categoryPath ?? "Tanpa kategori"}</span>
                            <span aria-hidden>·</span>
                            <span>{STATUS_LABEL[t.status]}</span>
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-6 text-center text-sm text-muted">
                {topics.length === 0
                  ? "Semua topikmu sudah ada di kategori ini."
                  : "Tidak ada topik yang cocok dengan pencarian."}
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="border-t border-line bg-danger/10 px-5 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/60 px-5 py-3">
            <span className="text-xs text-muted">
              {selected.size > 0 ? `${selected.size} topik dipilih` : "Centang topik yang ingin dimasukkan"}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={close} disabled={pending} className="btn-ghost">
                Batal
              </button>
              <button
                type="button"
                onClick={handleAssign}
                disabled={pending || selected.size === 0}
                className="btn-primary"
              >
                {pending ? "Memindahkan…" : "Masukkan topik"}
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
