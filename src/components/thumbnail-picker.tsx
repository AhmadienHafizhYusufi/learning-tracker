"use client";

import { forwardRef, useId, useImperativeHandle, useRef, useState } from "react";
import { isImageFile, uploadImage } from "@/lib/upload-image";

const ACCEPT_IMAGES = "image/png,image/jpeg,image/webp,image/gif";

export type ThumbnailPickerHandle = {
  /** Reset the selected thumbnail back to empty (used after creating a new record). */
  clear: () => void;
  /** True while a thumbnail upload request is still in flight. */
  isUploading: () => boolean;
};

/**
 * Optional image uploader shared by CategoryForm (`variant="free"`) and TopicForm
 * (`variant="thumbnail"`). Reuses client-side WebP compression and `/api/upload`, writing
 * the resulting storage URL to a hidden form field so Server Actions receive it via FormData.
 */
export const ThumbnailPicker = forwardRef<
  ThumbnailPickerHandle,
  { name?: string; initialUrl?: string | null; label?: string; variant?: "thumbnail" | "free" }
>(function ThumbnailPicker({ name = "thumbnailUrl", initialUrl = "", label, variant = "thumbnail" }, ref) {
  const isFree = variant === "free";
  const resolvedLabel = label ?? (isFree ? "Gambar (opsional)" : "Thumbnail (opsional)");
  const noun = isFree ? "gambar" : "thumbnail";
  const [url, setUrl] = useState(initialUrl ?? "");
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploadingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();

  useImperativeHandle(ref, () => ({
    clear: () => {
      setUrl("");
      setError(null);
    },
    isUploading: () => uploadingRef.current,
  }));

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (!isImageFile(file)) {
      setError("File yang dipilih bukan gambar");
      return;
    }
    setError(null);
    uploadingRef.current = true;
    setUploading(true);
    try {
      const uploadedUrl = await uploadImage(file);
      setUrl(uploadedUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal mengunggah ${noun}`);
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  }

  return (
    <div>
      <span id={labelId} className="label">
        {resolvedLabel}
      </span>

      {/* Hidden input carries the uploaded storage URL (or "" when cleared) inside FormData. */}
      <input type="hidden" name={name} value={url} />
      {/* Omit `name` so the raw File binary is never posted directly to the Server Action. */}
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT_IMAGES}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Clear value so selecting the same file again still fires onChange.
          e.target.value = "";
          void handleFile(file);
        }}
      />

      {url ? (
        <div className="space-y-2">
          <div className={`relative overflow-hidden rounded-lg border border-line bg-paper ${isFree ? "p-2" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={isFree ? "Preview gambar" : "Preview thumbnail"}
              // Free-size mode preserves the natural aspect ratio without cropping; thumbnail mode crops to a fixed banner.
              className={isFree ? "mx-auto block h-auto max-w-full rounded-md" : "h-40 w-full object-cover"}
            />
            {uploading && (
              <div className="absolute inset-0 flex items-center justify-center bg-paper/75 text-xs text-ink">
                <span className="mr-2 size-3.5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
                Mengunggah {noun}…
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="btn-ghost py-1.5 text-xs"
            >
              Ganti gambar
            </button>
            <button
              type="button"
              onClick={() => {
                setUrl("");
                setError(null);
              }}
              disabled={uploading}
              className="rounded-lg px-2.5 py-1.5 text-xs text-muted transition hover:bg-danger/10 hover:text-danger disabled:opacity-50"
            >
              {isFree ? "Hapus gambar" : "Hapus thumbnail"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          aria-labelledby={labelId}
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFile(e.dataTransfer.files[0]);
          }}
          className={`flex w-full items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-4 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-60 ${
            dragging
              ? "border-accent bg-accent-soft/40 text-accent"
              : "border-line bg-paper text-muted hover:border-accent hover:text-ink"
          }`}
        >
          {uploading ? (
            <>
              <span className="size-4 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
              <span>Mengunggah {noun}…</span>
            </>
          ) : (
            <>
              <ImageIcon />
              <span>
                <span className="block font-medium text-ink">
                  {isFree ? "Pilih atau seret gambar" : "Pilih atau seret gambar thumbnail"}
                </span>
                <span className="block text-xs text-muted">PNG, JPG, WebP, GIF · maks 4 MB</span>
              </span>
            </>
          )}
        </button>
      )}

      {error && (
        <p role="alert" className="mt-1.5 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
});

function ImageIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
      <circle cx="5.5" cy="6.25" r="1.25" />
      <path d="m2 12 3.8-3.6 2.7 2.4 2.2-2 3.3 3.2" strokeLinejoin="round" />
    </svg>
  );
}
