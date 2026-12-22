import "server-only";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { del } from "@vercel/blob";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { categories, studySessions, topics } from "@/db/schema";
import { imageOwner } from "./note-image";

/** Extract every uploaded image URL embedded in a rich-text HTML string. */
export function extractImageUrls(html: string | null | undefined): string[] {
  if (!html) return [];
  return [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
}

/**
 * Collect both the optional thumbnail URL and any inline `<img>` URLs from a rich-text
 * description so callers can pass a single candidate list to `deleteUnusedImages`.
 */
export function collectRecordImageUrls(record: {
  thumbnailUrl?: string | null;
  description?: string | null;
}): string[] {
  const urls = extractImageUrls(record.description);
  if (record.thumbnailUrl) urls.push(record.thumbnailUrl);
  return urls;
}

/**
 * Delete uploaded image files that are no longer referenced anywhere in this user's data.
 * Checks all five storage fields (session notes, topic thumbnails/descriptions, and
 * category thumbnails/descriptions) before deleting, because a user may reuse or copy-paste
 * the same uploaded image URL across records.
 * Failure to delete is logged and ignored (worst case: an orphaned file remains).
 */
export async function deleteUnusedImages(userId: number, urls: string[]) {
  for (const url of new Set(urls)) {
    if (imageOwner(url) !== userId) continue; // Only ever delete files owned by this user.
    try {
      // Run reference checks in parallel across every table that stores image URLs.
      const [[inSession], [inTopic], [inCategory]] = await Promise.all([
        db
          .select({ id: studySessions.id })
          .from(studySessions)
          .where(and(eq(studySessions.userId, userId), sql`strpos(${studySessions.note}, ${url}) > 0`))
          .limit(1),
        db
          .select({ id: topics.id })
          .from(topics)
          .where(
            and(
              eq(topics.userId, userId),
              or(eq(topics.thumbnailUrl, url), sql`strpos(${topics.description}, ${url}) > 0`),
            ),
          )
          .limit(1),
        db
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.userId, userId),
              or(eq(categories.thumbnailUrl, url), sql`strpos(${categories.description}, ${url}) > 0`),
            ),
          )
          .limit(1),
      ]);
      if (inSession || inTopic || inCategory) continue;

      if (url.startsWith("/uploads/dev/")) {
        await unlink(path.join(process.cwd(), "public", ...url.split("/").filter(Boolean)));
      } else if (process.env.BLOB_READ_WRITE_TOKEN) {
        await del(url);
      }
    } catch (err) {
      console.error("Gagal menghapus gambar lama:", url, err);
    }
  }
}
