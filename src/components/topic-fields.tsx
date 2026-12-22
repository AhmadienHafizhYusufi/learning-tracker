import type { Topic } from "@/db/schema";
import { STATUS_LABEL, STATUS_ORDER } from "@/lib/format";
import type { CategoryOption } from "@/lib/queries";

/**
 * Shared topic form fields for both creating and editing a topic.
 * Categories are selected from the user's managed `categories` table (or left empty
 * for "Tanpa kategori"). Pass `defaultCategoryId` when adding a topic from inside
 * a specific category page so that category is pre-selected automatically.
 */
export function TopicFields({
  topic,
  categories,
  defaultCategoryId,
}: {
  topic?: Pick<Topic, "title" | "categoryId" | "description" | "status">;
  categories: CategoryOption[];
  defaultCategoryId?: number | null;
}) {
  const initialCategoryId = topic ? topic.categoryId : (defaultCategoryId ?? null);

  return (
    <>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="title">
          Judul topik
        </label>
        <input
          id="title"
          name="title"
          required
          maxLength={200}
          defaultValue={topic?.title}
          placeholder="mis. React Hooks"
          className="input"
        />
      </div>
      <div>
        <label className="label" htmlFor="categoryId">
          Kategori
        </label>
        <select
          id="categoryId"
          name="categoryId"
          defaultValue={initialCategoryId !== null ? String(initialCategoryId) : ""}
          className="input"
        >
          <option value="">Tanpa kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="status">
          Status
        </label>
        <select id="status" name="status" defaultValue={topic?.status ?? "todo"} className="input">
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="description">
          Deskripsi / tujuan
        </label>
        <textarea
          id="description"
          name="description"
          rows={2}
          defaultValue={topic?.description ?? ""}
          placeholder="Apa yang ingin dicapai dari topik ini?"
          className="input resize-y"
        />
      </div>
    </>
  );
}
