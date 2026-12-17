/**
 * The stream a game's interactions write and its sound, particles and HUD read: a contact, a hit, a
 * pickup, a throw, each a plain object of the game's own union (a `kind` and whatever it carries).
 * The sim writes on its fixed step and never calls into the browser; each reader keeps a cursor and
 * reads what is new once a frame.
 *
 * A fixed-size ring: when it is full the oldest is overwritten, so a reader more than `capacity`
 * events behind misses the oldest of them (and is told how many). Pure.
 */

export interface PlayEvent {
  readonly kind: string
}

export class EventStream<E extends PlayEvent> {
  private readonly ring: (E | undefined)[]
  /** Events ever written: the cursor a reader that has read everything holds. */
  written = 0

  constructor(readonly capacity = 256) {
    this.ring = new Array<E | undefined>(capacity)
  }

  emit(event: E): void {
    this.ring[this.written % this.capacity] = event
    this.written++
  }

  /** Visits the events after `cursor`, oldest first; returns the new cursor and how many were lost to the ring wrapping. */
  read(cursor: number, visit: (event: E) => void): { readonly cursor: number; readonly missed: number } {
    const from = Math.max(cursor, this.written - this.capacity)
    for (let i = from; i < this.written; i++) visit(this.ring[i % this.capacity]!)
    return { cursor: this.written, missed: from - cursor }
  }

  clear(): void {
    this.ring.fill(undefined)
    this.written = 0
  }
}
