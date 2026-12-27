export type LanguagePreference = 'auto' | 'vi' | 'en';
export type ResolvedLocale = 'vi' | 'en';

const STORAGE_KEY = 'vtfs_lang_pref';

/**
 * Resolves browser/system navigator languages deterministically to 'vi' or 'en'.
 * Vietnamese ('vi', 'vi-VN', ...) maps to 'vi'; all other locales default to 'en' (European math presentation).
 */
export function detectBrowserLocale(): ResolvedLocale {
  if (typeof navigator === 'undefined') return 'vi';
  const langs: string[] = [];
  if (Array.isArray(navigator.languages)) {
    langs.push(...navigator.languages);
  }
  if (navigator.language) {
    langs.push(navigator.language);
  }
  for (const l of langs) {
    const norm = l.trim().toLowerCase();
    if (!norm) continue;
    if (norm === 'vi' || norm.startsWith('vi-')) return 'vi';
    if (norm === 'en' || norm.startsWith('en-')) return 'en';
    // Non-Vietnamese international browsers default to English (European convention)
    return 'en';
  }
  return 'vi';
}

export function loadStoredLanguagePreference(): LanguagePreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'vi' || raw === 'en') return raw;
  } catch {
    // Storage unavailable in restricted iframe contexts
  }
  return 'auto';
}

export function saveLanguagePreference(pref: LanguagePreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Storage unavailable
  }
}

export function resolveLocale(pref: LanguagePreference): ResolvedLocale {
  return pref === 'auto' ? detectBrowserLocale() : pref;
}

/**
 * Formats an interval according to locale convention:
 * - 'vi' (Vietnamese textbook): (a; b), [a; b), (a; b], [a; b]
 * - 'en' (Continental European / ISO 80000-2): ]a, b[, [a, b[, ]a, b], [a, b]
 */
export function formatIntervalNotation(
  leftStr: string,
  rightStr: string,
  leftInclusive: boolean,
  rightInclusive: boolean,
  locale: ResolvedLocale
): string {
  if (locale === 'en') {
    const lB = leftInclusive ? '[' : ']';
    const rB = rightInclusive ? ']' : '[';
    return `${lB}${leftStr}, ${rightStr}${rB}`;
  }
  const lB = leftInclusive ? '[' : '(';
  const rB = rightInclusive ? ']' : ')';
  return `${lB}${leftStr}; ${rightStr}${rB}`;
}

export function getBracketGlyph(side: 'left' | 'right', inclusive: boolean, locale: ResolvedLocale): string {
  if (side === 'left') {
    if (inclusive) return '[';
    return locale === 'en' ? ']' : '(';
  }
  if (inclusive) return ']';
  return locale === 'en' ? '[' : ')';
}
