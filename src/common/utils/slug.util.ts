const DEFAULT_SLUG = 'post';

export function slugify(value: string, fallback = DEFAULT_SLUG): string {
  const slug = value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug.length > 0 ? slug : fallback;
}

export function slugWithSuffix(base: string, suffix: number): string {
  if (suffix <= 1) return base;
  return `${base}-${suffix}`;
}

export function nextAvailableSlug(
  base: string,
  taken: Iterable<string>,
): string {
  const used = taken instanceof Set ? taken : new Set(taken);
  if (!used.has(base)) return base;

  let suffix = 2;
  let candidate = slugWithSuffix(base, suffix);
  while (used.has(candidate)) {
    suffix += 1;
    candidate = slugWithSuffix(base, suffix);
  }
  return candidate;
}
