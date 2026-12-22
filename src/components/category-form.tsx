"use client";

import { useId, useRef, useState, useTransition } from "react";
import { createCategory, updateCategory } from "@/app/actions";

/**
 * Reusable form for creating or editing a learning category.
 * Uses a client transition so server validation and duplicate-name errors are rendered
 * inline instead of escalating to the route error boundary.
 */
export function CategoryForm({
  category,
  submitLabel,
  onSuccess,
  onCancel,
}: {
  category?: { id: number; name: string; description: string | null };
  submitLabel?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const isEdit = Boolean(category);
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const nameId = useId();
  const descId = useId();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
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
        if (!isEdit) formRef.current?.reset();
        else setSaved(true);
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
        <label className="label" htmlFor={nameId}>
          Nama kategori
        </label>
        <input
          id={nameId}
          name="name"
          required
          maxLength={100}
          defaultValue={category?.name ?? ""}
          placeholder="mis. Frontend, Backend, Sistem Operasi"
          className="input"
        />
      </div>
      <div>
        <label className="label" htmlFor={descId}>
          Deskripsi
        </label>
        <textarea
          id={descId}
          name="description"
          rows={2}
          maxLength={500}
          defaultValue={category?.description ?? ""}
          placeholder="Catatan singkat cakupan kategori ini (opsional)"
          className="input resize-y"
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
