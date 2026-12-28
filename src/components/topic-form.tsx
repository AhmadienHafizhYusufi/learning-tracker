"use client";

import { useId, useRef, useState, useTransition } from "react";
import { createTopic, updateTopic } from "@/app/actions";
import type { Topic } from "@/db/schema";
import { STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import type { CategoryOption } from "@/lib/queries";
import { RichTextEditor, type RichTextEditorHandle } from "./rich-text-editor";
import { ThumbnailPicker, type ThumbnailPickerHandle } from "./thumbnail-picker";

/**
 * Unified form for creating and editing a learning topic, with category selection,
 * status selector, optional thumbnail uploader, and the same RichTextEditor used
 * in study session notes.
 */
export function TopicForm({
  topic,
  categories,
  defaultCategoryId,
  submitLabel,
  onCancel,
}: {
  topic?: Pick<Topic, "id" | "title" | "categoryId" | "description" | "thumbnailUrl" | "status">;
  categories: CategoryOption[];
  defaultCategoryId?: number | null;
  submitLabel?: string;
  /** Optional cancel handler used when the form is rendered inside a modal dialog. */
  onCancel?: () => void;
}) {
  const isEdit = Boolean(topic);
  const uid = useId();
  const thumbRef = useRef<ThumbnailPickerHandle>(null);
  const editorRef = useRef<RichTextEditorHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const initialCategoryId = topic ? topic.categoryId : (defaultCategoryId ?? null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (thumbRef.current?.isUploading() || editorRef.current?.isUploading()) {
      setError("Tunggu sampai upload gambar selesai.");
      return;
    }

    setError(null);
    setSaved(false);
    const formData = new FormData(e.currentTarget);

    startTransition(async () => {
      try {
        // On create, `createTopic` redirects to `/topics/[id]` and may resolve to undefined.
        const res = isEdit ? await updateTopic(formData) : await createTopic(formData);
        if (res && !res.ok) {
          setError(res.error);
          return;
        }
        if (isEdit) setSaved(true);
      } catch {
        setError(isEdit ? "Gagal menyimpan topik. Coba lagi." : "Gagal membuat topik. Coba lagi.");
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2">
      {topic && <input type="hidden" name="id" value={topic.id} />}

      <div className="sm:col-span-2">
        <label className="label" htmlFor={`${uid}-title`}>
          Judul topik
        </label>
        <input
          id={`${uid}-title`}
          name="title"
          required
          maxLength={200}
          defaultValue={topic?.title ?? ""}
          placeholder="mis. React Hooks"
          className="input"
        />
      </div>

      <div>
        <label className="label" htmlFor={`${uid}-categoryId`}>
          Kategori
        </label>
        <select
          id={`${uid}-categoryId`}
          name="categoryId"
          defaultValue={initialCategoryId !== null ? String(initialCategoryId) : ""}
          className="input"
        >
          <option value="">Tanpa kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.pathLabel}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="label" htmlFor={`${uid}-status`}>
          Status
        </label>
        <select
          id={`${uid}-status`}
          name="status"
          defaultValue={topic?.status ?? "todo"}
          className="input"
        >
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>

      <div className="sm:col-span-2">
        <ThumbnailPicker ref={thumbRef} initialUrl={topic?.thumbnailUrl} />
      </div>

      <div className="sm:col-span-2">
        <span className="label">Deskripsi / tujuan</span>
        <RichTextEditor
          ref={editorRef}
          name="description"
          initialContent={topic?.description ?? ""}
          placeholder="Apa yang ingin dicapai dari topik ini? Mendukung format teks, kode, tabel, dan gambar."
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger sm:col-span-2">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-accent sm:col-span-2">
          Perubahan topik disimpan.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Menyimpan…" : (submitLabel ?? (isEdit ? "Simpan perubahan" : "Simpan topik"))}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={pending} className="btn-ghost">
            Batal
          </button>
        )}
      </div>
    </form>
  );
}
