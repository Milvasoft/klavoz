const TR_MAP: Record<string, string> = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ç: 'c', Ç: 'c', ö: 'o', Ö: 'o', ü: 'u', Ü: 'u' }

/** Lowercase ASCII words joined by dashes: "New contact" → new-contact, "Kişi ekle" → kisi-ekle. */
export function slugify(text: string, maxWords = 4): string {
  const ascii = text
    .replace(/[ıİşŞğĞçÇöÖüÜ]/g, ch => TR_MAP[ch] ?? ch)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
  const words = ascii.split(/[^a-z0-9]+/).filter(Boolean).slice(0, maxWords)
  return words.join('-').slice(0, 40).replace(/-+$/, '')
}

/** A data-tour name for an element label that is not taken yet on this site; `fallback` when the label has no letters. */
export function suggestTagName(label: string, existing: Iterable<string> = [], fallback = 'element'): string {
  const taken = new Set(existing)
  const base = slugify(label) || slugify(fallback) || 'element'
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) {
    const name = `${base}-${i}`
    if (!taken.has(name)) return name
  }
}

/** A tag name is lowercase letters, digits and dashes, starting with a letter. */
export function isValidTagName(name: string): boolean {
  return /^[a-z][a-z0-9-]{0,47}$/.test(name)
}
