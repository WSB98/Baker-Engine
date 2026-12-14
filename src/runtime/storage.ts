/**
 * Text kept between visits, by key: the three methods of `localStorage` a game uses. A desktop shell
 * implements the same three over its own files, so a game's saves and settings never name the
 * browser's storage.
 */
export type TextStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The browser's local storage, or null where it refuses it outright (storage switched off). */
export function browserStore(): TextStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** A store that lasts as long as the page: for tests, and for a game that must not touch a real save. */
export function memoryStore(): TextStore {
  const kept = new Map<string, string>()
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, String(value)),
    removeItem: (key) => void kept.delete(key),
  }
}
