/** Writes wait this long, so a slider being dragged saves once it settles, not on every pixel. */
const SAVE_DELAY_MS = 150

/**
 * A small settings object kept in localStorage, with listeners. `read` picks the valid fields out
 * of whatever was saved (an old shape, a hand edit), so a bad value falls back to its default
 * instead of breaking the page. Storage can refuse (a private window); the values still hold for
 * the visit.
 *
 * Two tabs of one game share the key. Each follows the other's saves (the `storage` event) and
 * writes only its own unsaved changes on top: before, the tab closed last wrote its whole stale copy
 * back over whatever the other had changed (found 2026-11-18).
 */
export class Persisted<T extends object> {
  private value: T
  private readonly listeners = new Set<(value: T) => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Fields changed here and not yet written: they win over another tab's save until they are. */
  private pending: Partial<T> = {}

  constructor(
    private readonly key: string,
    private readonly defaults: T,
    private readonly read: (saved: Partial<Record<keyof T, unknown>>) => Partial<T>,
  ) {
    this.value = { ...defaults, ...this.load() }
    if (typeof addEventListener === 'function') addEventListener('storage', this.onStorage)
  }

  get(): T {
    return this.value
  }

  set(patch: Partial<T>): void {
    this.value = { ...this.value, ...patch }
    this.pending = { ...this.pending, ...patch }
    this.notify()
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.save(), SAVE_DELAY_MS)
  }

  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Write unsaved changes now (also on the way out of the page, so a last change is never lost), over
   * what's stored now rather than over this tab's copy of it. Nothing unsaved, nothing written.
   */
  save(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (Object.keys(this.pending).length === 0) return
    const merged = { ...this.defaults, ...this.load(), ...this.pending }
    this.pending = {}
    try {
      localStorage.setItem(this.key, JSON.stringify(merged))
    } catch {
      // Refused: the setting still holds for this visit.
    }
  }

  /** Stop following other tabs and write anything unsaved. */
  dispose(): void {
    this.save()
    if (typeof removeEventListener === 'function') removeEventListener('storage', this.onStorage)
    this.listeners.clear()
  }

  /** The valid fields of what's stored, or none. */
  private load(): Partial<T> {
    try {
      return this.read(JSON.parse(localStorage.getItem(this.key) ?? '{}') as Partial<Record<keyof T, unknown>>)
    } catch {
      return {}
    }
  }

  /** Another tab saved: take its values, keeping this tab's unsaved changes on top. */
  private readonly onStorage = (e: StorageEvent): void => {
    if (e.key !== this.key) return
    this.value = { ...this.defaults, ...this.load(), ...this.pending }
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener(this.value)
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
