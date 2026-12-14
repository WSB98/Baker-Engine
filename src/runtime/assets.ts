/**
 * A game's files by id (`flag:torrek`), not by path: where each one is lives in one place. In the
 * browser the URLs are the bundler's (Vite's `import.meta.glob` with `?url`); a desktop shell
 * registers its own (`file:` or its protocol) under the same ids, and nothing else changes.
 *
 * Each file is read once and kept: `image` decodes it, `bytes` fetches it.
 */
export class Assets {
  private readonly urls = new Map<string, string>()
  private readonly images = new Map<string, Promise<HTMLImageElement>>()
  private readonly reads = new Map<string, Promise<ArrayBuffer>>()

  constructor(entries: Iterable<readonly [id: string, url: string]> = []) {
    for (const [id, url] of entries) this.register(id, url)
  }

  /** Says where an id's file is, replacing any earlier answer (and forgetting what was read from it). */
  register(id: string, url: string): void {
    this.urls.set(id, url)
    this.images.delete(id)
    this.reads.delete(id)
  }

  /** Every id registered that starts with `prefix`, in the order registered. */
  ids(prefix = ''): string[] {
    return [...this.urls.keys()].filter((id) => id.startsWith(prefix))
  }

  url(id: string): string | null {
    return this.urls.get(id) ?? null
  }

  /** The file as an image, decoded and ready to draw. Rejects for an id never registered, or a file that can't be read. */
  image(id: string): Promise<HTMLImageElement> {
    let kept = this.images.get(id)
    if (!kept) {
      const url = this.urls.get(id)
      if (url === undefined) return Promise.reject(new Error(`no asset ${id}`))
      const image = new Image()
      image.src = url
      kept = image.decode().then(() => image)
      this.images.set(id, kept)
    }
    return kept
  }

  /** The file's bytes. Rejects for an id never registered, or a failed read. */
  bytes(id: string): Promise<ArrayBuffer> {
    let kept = this.reads.get(id)
    if (!kept) {
      const url = this.urls.get(id)
      if (url === undefined) return Promise.reject(new Error(`no asset ${id}`))
      kept = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`asset ${id}: ${r.status} ${r.statusText}`))))
      this.reads.set(id, kept)
    }
    return kept
  }
}
