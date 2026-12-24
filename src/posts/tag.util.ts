import { slugify } from '../common/utils/slug.util.js';

export type NormalizedTag = {
  name: string;
  slug: string;
};

export function normalizeTags(tags: string[] | undefined): NormalizedTag[] {
  if (!tags) return [];

  const seen = new Set<string>();
  const normalized: NormalizedTag[] = [];
  for (const tag of tags) {
    const name = tag.trim();
    if (!name) continue;
    const slug = slugify(name, name.toLowerCase());
    if (seen.has(slug)) continue;
    seen.add(slug);
    normalized.push({ name, slug });
  }
  return normalized;
}
