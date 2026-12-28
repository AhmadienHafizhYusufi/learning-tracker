"use client";

import { useId, useMemo, useRef, useState, useTransition } from "react";
import { createTopic, updateTopic } from "@/app/actions";
import type { Topic } from "@/db/schema";
import { STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import type { CategoryOption } from "@/lib/queries";
import { RichTextEditor, type RichTextEditorHandle } from "./rich-text-editor";
import { ThumbnailPicker, type ThumbnailPickerHandle } from "./thumbnail-picker";

/**
 * Resolve the top-level ancestor category ID for any category/subcategory in `byId`.
 * Includes a visited-set guard in case malformed data ever forms a cycle.
 */
function findRootCategoryId(
  catId: number | null,
  byId: Map<number, CategoryOption>,
): number | null {
  if (catId === null) return null;
  let cur = byId.get(catId);
  if (!cur) return null;
  const seen = new Set<number>([cur.id]);
  while (cur.parentId !== null && !seen.has(cur.parentId)) {
    const parent = byId.get(cur.parentId);
    if (!parent) break;
    seen.add(parent.id);
    cur = parent;
  }
  return cur.id;
}

/**
 * Unified form for creating and editing a learning topic, with an explicit two-step
 * Kategori + Sub kategori selector, status selector, optional thumbnail uploader,
 * and the same RichTextEditor used in study session notes.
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

  const { byId, rootCategories } = useMemo(() => {
    const map = new Map(categories.map((c) => [c.id, c]));
    const roots = categories.filter((c) => c.depth === 0);
    return { byId: map, rootCategories: roots };
  }, [categories]);

  const initialRootId = findRootCategoryId(initialCategoryId, byId);
  const [selectedRootId, setSelectedRootId] = useState<string>(
    initialRootId !== null ? String(initialRootId) : "",
  );
  const [selectedSubId, setSelectedSubId] = useState<string>(
    initialCategoryId !== null && initialCategoryId !== initialRootId
      ? String(initialCategoryId)
      : "",
  );

  // Collect all nested subcategories belonging to the currently selected top-level category.
  const subCategories = useMemo(() => {
    if (!selectedRootId) return [];
    const rootNum = Number(selectedRootId);
    const rootName = byId.get(rootNum)?.name ?? "";
    const prefix = rootName ? `${rootName} / ` : "";
    return categories
      .filter((c) => c.depth > 0 && findRootCategoryId(c.id, byId) === rootNum)
      .map((c) => ({
        ...c,
        // Strip the root category prefix so the Sub kategori dropdown stays concise.
        relativeLabel:
          prefix && c.pathLabel.startsWith(prefix) ? c.pathLabel.slice(prefix.length) : c.pathLabel,
      }));
  }, [byId, categories, selectedRootId]);

  const selectedRootName = selectedRootId ? (byId.get(Number(selectedRootId))?.name ?? "") : "";
  // Submit the subcategory ID when chosen; otherwise submit the top-level category ID (or "" for uncategorized).
  const effectiveCategoryId = selectedSubId || selectedRootId;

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
      <input type="hidden" name="categoryId" value={effectiveCategoryId} />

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
        <label className="label" htmlFor={`${uid}-rootCategory`}>
          Kategori
        </label>
        <select
          id={`${uid}-rootCategory`}
          value={selectedRootId}
          onChange={(e) => {
            setSelectedRootId(e.target.value);
            // Reset subcategory whenever the top-level category changes so stale IDs cannot submit.
            setSelectedSubId("");
          }}
          className="input"
        >
          <option value="">Tanpa kategori</option>
          {rootCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="label" htmlFor={`${uid}-subCategory`}>
          Sub kategori (opsional)
        </label>
        <select
          id={`${uid}-subCategory`}
          value={selectedSubId}
          disabled={!selectedRootId || subCategories.length === 0}
          onChange={(e) => setSelectedSubId(e.target.value)}
          className="input disabled:cursor-not-allowed disabled:opacity-60"
        >
          {!selectedRootId ? (
            <option value="">Pilih kategori dulu</option>
          ) : subCategories.length === 0 ? (
            <option value="">Tidak ada sub kategori</option>
          ) : (
            <>
              <option value="">Langsung di {selectedRootName}</option>
              {subCategories.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.relativeLabel}
                </option>
              ))}
            </>
          )}
        </select>
      </div>

      <div className="sm:col-span-2">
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
