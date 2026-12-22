"use client";

import Link from "next/link";
import { useId, useRef } from "react";
import { LogSessionForm } from "./log-session-form";

type Props =
  | { topicId: number; topicTitle?: string; topics?: never }
  | { topicId?: never; topicTitle?: never; topics: { id: number; title: string }[] };

/**
 * Floating bottom-right "+" button (FAB) that opens the "Catat sesi belajar" form
 * inside a native `<dialog>` modal. Keeps Dashboard and Topic detail pages focused
 * on reading progress/notes while keeping session logging one click away at any scroll depth.
 */
export function FloatingLogSessionButton(props: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Track whether mousedown began on the backdrop itself so dragging text selection
  // outside the dialog bounds does not accidentally dismiss the form.
  const backdropDownRef = useRef(false);
  const titleId = useId();

  function open() {
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  const hasTopics = props.topicId !== undefined || (props.topics?.length ?? 0) > 0;

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label="Catat sesi belajar baru"
        title="Catat sesi belajar"
        className="fixed right-5 bottom-5 z-30 grid size-14 place-items-center rounded-full bg-accent text-card shadow-lg transition hover:brightness-110 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:right-8 sm:bottom-8"
      >
        <PlusIcon />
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
                Catat sesi belajar
              </h2>
              {props.topicTitle && (
                <p className="mt-0.5 truncate text-xs text-muted">{props.topicTitle}</p>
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

          {hasTopics ? (
            props.topicId !== undefined ? (
              <LogSessionForm topicId={props.topicId} onDone={close} onCancel={close} />
            ) : (
              <LogSessionForm topics={props.topics ?? []} onDone={close} onCancel={close} />
            )
          ) : (
            <div className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
              Buat topik dulu sebelum mencatat sesi.{" "}
              <Link href="/categories" onClick={close} className="text-accent hover:underline">
                Buka kategori
              </Link>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

function PlusIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}
