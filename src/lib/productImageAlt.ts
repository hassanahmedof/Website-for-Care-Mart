import type { StorefrontCatalogItem } from '../types/storefront';

export type ProductImageAltInput = {
  name?: StorefrontCatalogItem['name'] | null;
  brand?: StorefrontCatalogItem['brand'] | null;
  category?: StorefrontCatalogItem['category'] | null;
};

const MAX_ALT_LENGTH = 125;

// Generic category descriptors that should not suppress appending a category
// (e.g. "Baby Lotion" with category "Baby Care" should still include "– Baby Care").
const GENERIC_CATEGORY_WORDS = new Set([
  'baby',
  'babies',
  'kid',
  'kids',
  'child',
  'children',
  'adult',
  'adults',
  'family',
  'personal',
  'daily',
  'everyday',
  'care',
  'hygiene',
  'health',
  'healthcare',
  'essential',
  'essentials',
  'product',
  'products',
  'item',
  'items',
  'general',
  'other',
  'home',
  'household',
  'all',
  'and',
  'for',
  'of',
  'the',
  'with',
  'in',
  'by',
  'to',
  'new',
  'wet',
  'dry',
  'soft',
  'mild',
  'gentle',
  'pure',
  'fresh',
]);

function normalizeWhitespace(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B\u0060\u00B4]/g, "'")
    .replace(/[^a-z0-9'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemToken(token: string): string {
  const clean = token.replace(/'s$/i, '');
  if (clean.length <= 3) return clean;
  if (clean.endsWith('ies') && clean.length > 4) {
    return `${clean.slice(0, -3)}y`;
  }
  if (clean.endsWith('es') && /(sh|ch|x|z|s)es$/.test(clean) && clean.length > 4) {
    return clean.slice(0, -2);
  }
  if (clean.endsWith('s') && !clean.endsWith('ss')) {
    return clean.slice(0, -1);
  }
  return clean;
}

function tokenizeNormalized(normalized: string): string[] {
  if (!normalized) return [];
  return normalized.split(' ').filter(Boolean);
}

function containsPhrase(haystackNormalized: string, phraseNormalized: string): boolean {
  if (!haystackNormalized || !phraseNormalized) return false;
  return ` ${haystackNormalized} `.includes(` ${phraseNormalized} `);
}

function brandAlreadyIncluded(nameNormalized: string, brandNormalized: string): boolean {
  if (!nameNormalized || !brandNormalized) return false;
  if (containsPhrase(nameNormalized, brandNormalized)) return true;

  // Handle straight/stripped apostrophes (e.g. "Johnsons" vs "Johnson's")
  const nameNoApos = nameNormalized.replace(/'/g, '');
  const brandNoApos = brandNormalized.replace(/'/g, '');
  return containsPhrase(nameNoApos, brandNoApos);
}

function categoryAlreadyIncluded(nameNormalized: string, categoryNormalized: string): boolean {
  if (!nameNormalized || !categoryNormalized) return false;
  if (containsPhrase(nameNormalized, categoryNormalized)) return true;

  const categoryTokens = tokenizeNormalized(categoryNormalized);
  const meaningfulNouns = categoryTokens.filter((token) => !GENERIC_CATEGORY_WORDS.has(token));
  if (meaningfulNouns.length === 0) return false;

  const nameStems = new Set(tokenizeNormalized(nameNormalized).map(stemToken));
  return meaningfulNouns.some((noun) => nameStems.has(stemToken(noun)));
}

function truncateCleanly(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  const slice = text.slice(0, maxLength + 1);
  const lastSpace = slice.lastIndexOf(' ');
  let truncated = lastSpace > 0 ? slice.slice(0, lastSpace) : text.slice(0, maxLength);

  // Strip dangling trailing separators or connector words left behind by truncation
  truncated = truncated.replace(/[\s–—\-,:;&/]+$/, '');
  truncated = truncated.replace(/\s+\bby$/i, '');
  truncated = truncated.replace(/[\s–—\-,:;&/]+$/, '').trim();

  return truncated;
}

/**
 * Builds natural, accessible, duplicate-free product image alt text from
 * in-memory storefront catalog fields.
 */
export function buildProductImageAlt(product: ProductImageAltInput | null | undefined): string {
  const name = normalizeWhitespace(product?.name);
  const brand = normalizeWhitespace(product?.brand);
  const category = normalizeWhitespace(product?.category);

  if (!name) {
    if (brand && category) {
      return truncateCleanly(`${brand} – ${category}`, MAX_ALT_LENGTH);
    }
    return truncateCleanly(brand || category, MAX_ALT_LENGTH);
  }

  const nameNormalized = normalizeForMatch(name);
  const brandNormalized = normalizeForMatch(brand);
  const categoryNormalized = normalizeForMatch(category);

  let alt = name;

  if (brand && !brandAlreadyIncluded(nameNormalized, brandNormalized)) {
    const withBrand = `${alt} by ${brand}`;
    if (withBrand.length <= MAX_ALT_LENGTH) {
      alt = withBrand;
    }
  }

  if (
    category &&
    !categoryAlreadyIncluded(nameNormalized, categoryNormalized) &&
    categoryNormalized !== brandNormalized
  ) {
    const withCategory = `${alt} – ${category}`;
    if (withCategory.length <= MAX_ALT_LENGTH) {
      alt = withCategory;
    }
  }

  return truncateCleanly(alt, MAX_ALT_LENGTH);
}
