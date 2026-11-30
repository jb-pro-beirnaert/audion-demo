// Brand matching (pure, unit-tested): the same brand heard on several stations, or
// spelled differently by the transcription, must end up as a single brand.

/** Lowercase, no accents, letters and digits only: "E.Leclerc" → "eleclerc". */
export const brandKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'et')
    .replace(/[^a-z0-9]/g, '');

/** Shortest key for which "one contains the other" is trusted (avoids "sfr" ⊂ "sfrbox"-like noise on tiny keys). */
const MIN_CONTAINED = 5;

export function matchBrand<T extends { key: string }>(
  candidate: { brand: string; knownBrand: string | null },
  brands: T[],
): T | null {
  const byKey = new Map(brands.map((b) => [b.key, b]));
  if (candidate.knownBrand) {
    const known = byKey.get(brandKey(candidate.knownBrand));
    if (known) return known;
  }
  const key = brandKey(candidate.brand);
  if (!key) return null;
  const exact = byKey.get(key);
  if (exact) return exact;
  // "Téléthon" vs "AFM-Téléthon", "KPop Demon Hunters" vs "KPop Demon Hunters Golden World Tour".
  const contained = brands.filter(
    (b) => Math.min(b.key.length, key.length) >= MIN_CONTAINED && (b.key.includes(key) || key.includes(b.key)),
  );
  return contained.length === 1 ? contained[0]! : null;
}
