"use client";

import { useId, useRef, useState, useTransition } from "react";
import { createCategory, updateCategory } from "@/app/actions";
import type { CategoryOption } from "@/lib/queries";
import { RichTextEditor, type RichTextEditorHandle } from "./rich-text-editor";
import { ThumbnailPicker, type ThumbnailPickerHandle } from "./thumbnail-picker";

/**
 * Reusable form for creating or editing a learning category (or subcategory) with an optional
 * parent selector, free-sized image uploader, and the same RichTextEditor used for study sessions.
 * Blocks submission while any image upload is still in flight.
 */
export function CategoryForm({
  category,
  parentOptions = [],
  defaultParentId = null,
  submitLabel,
  onSuccess,
  onCancel,
}: {
  category?: {
    id: number;
    parentId: number | null;
    name: string;
    description: string | null;
    thumbnailUrl: string | null;
  };
  /** Allowed parent category options (already excluding self and descendants when editing). */
  parentOptions?: CategoryOption[];
  defaultParentId?: number | null;
  submitLabel?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const isEdit = Boolean(category);
  const formRef = useRef<HTMLFormElement>(null);
  const thumbRef = useRef<ThumbnailPickerHandle>(null);
  const editorRef = useRef<RichTextEditorHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const uid = useId();

  const initialParentId = category ? category.parentId : defaultParentId;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Guard against saving before async image uploads finish writing URLs to hidden inputs.
    if (thumbRef.current?.isUploading() || editorRef.current?.isUploading()) {
      setError("Tunggu sampai upload gambar selesai.");
      return;
    }

    setError(null);
    setSaved(false);
    const formData = new FormData(e.currentTarget);

    startTransition(async () => {
      try {
        const res = isEdit ? await updateCategory(formData) : await createCategory(formData);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        // Reset inputs only on creation so users can add multiple categories consecutively.
        if (!isEdit) {
          formRef.current?.reset();
          thumbRef.current?.clear();
          editorRef.current?.clear();
        } else {
          setSaved(true);
        }
        onSuccess?.();
      } catch {
        setError(isEdit ? "Gagal menyimpan kategori. Coba lagi." : "Gagal membuat kategori. Coba lagi.");
      }
    });
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="grid gap-3">
      {category && <input type="hidden" name="id" value={category.id} />}
      <div>
        <label className="label" htmlFor={`${uid}-name`}>
          Nama kategori
        </label>
        <input
          id={`${uid}-name`}
          name="name"
          required
          maxLength={100}
          defaultValue={category?.name ?? ""}
          placeholder="mis. Frontend, Backend, Sistem Operasi"
          className="input"
        />
      </div>

      {parentOptions.length > 0 && (
        <div>
          <label className="label" htmlFor={`${uid}-parentId`}>
            Kategori induk (opsional)
          </label>
          <select
            id={`${uid}-parentId`}
            name="parentId"
            defaultValue={initialParentId !== null ? String(initialParentId) : ""}
            className="input"
          >
            <option value="">Tidak ada (kategori utama)</option>
            {parentOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.pathLabel}
              </option>
            ))}
          </select>
        </div>
      )}

      <ThumbnailPicker ref={thumbRef} initialUrl={category?.thumbnailUrl} variant="free" />

      <div>
        <span className="label">Deskripsi</span>
        <RichTextEditor
          ref={editorRef}
          name="description"
          initialContent={category?.description ?? ""}
          placeholder="Ringkasan atau catatan cakupan kategori ini (opsional). Mendukung format teks, kode, tabel, dan gambar."
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {saved && !onSuccess && (
        <p role="status" className="text-sm text-accent">
          Perubahan kategori disimpan.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={pending} className="btn-ghost">
            Batal
          </button>
        )}
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Menyimpan…" : (submitLabel ?? (isEdit ? "Simpan perubahan" : "Simpan kategori"))}
        </button>
      </div>
    </form>
  );
}
