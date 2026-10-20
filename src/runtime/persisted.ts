/** Writes wait this long, so a slider being dragged saves once it settles, not on every pixel. */
const SAVE_DELAY_MS = 150

/**
 * A small settings object kept in localStorage, with listeners. `read` picks the valid fields out
 * of whatever was saved (an old shape, a hand edit), so a bad value falls back to its default
 * instead of breaking the page. Storage can refuse (a private window); the values still hold for
 * the visit.
 */
export class Persisted<T extends object> {
  private value: T
  private readonly listeners = new Set<(value: T) => void>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly key: string,
    defaults: T,
    read: (saved: Partial<Record<keyof T, unknown>>) => Partial<T>,
  ) {
    let saved: Partial<T> = {}
    try {
      saved = read(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Record<keyof T, unknown>>)
    } catch {
      // Unreadable or unavailable: defaults.
    }
    this.value = { ...defaults, ...saved }
  }

  get(): T {
    return this.value
  }

  set(patch: Partial<T>): void {
    this.value = { ...this.value, ...patch }
    for (const listener of this.listeners) listener(this.value)
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.save(), SAVE_DELAY_MS)
  }

  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Write now (also on the way out of the page, so a last change is never lost). */
  save(): void {
    this.timer = null
    try {
      localStorage.setItem(this.key, JSON.stringify(this.value))
    } catch {
      // Refused: the setting still holds for this visit.
    }
  }
}

/** Field readers for `read`: each returns the saved value only if it has the right shape. */
export const pick = {
  boolean: (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined),
  level: (v: unknown): number | undefined => (typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined),
  oneOf:
    <V extends string | number>(options: readonly V[]) =>
    (v: unknown): V | undefined =>
      options.includes(v as V) ? (v as V) : undefined,
}

/** Drop the fields a reader rejected, so the defaults show through. */
export const defined = <T extends object>(fields: { [K in keyof T]?: T[K] | undefined }): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<T>
