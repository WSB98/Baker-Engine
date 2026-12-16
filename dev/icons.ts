import packUrl from '../src/icons/game-icons.pack.gz?url'
import { ICON_AUTHORS, LICENSE_URLS, authorOf, findIcons, iconSvg, unpackIcons, type IconId } from '../src/icons'

/**
 * Browse Baker's icon set: the whole pack, fetched and unpacked here (the one place it is loaded
 * whole), searched by words in `author/name`. Pick one for its id, author, license and size.
 *   ?q=<words>   start with a search        ?id=<author/name>   start with an icon picked
 * window.baker exposes { icons, find } for scripted checks.
 */
const params = new URLSearchParams(location.search)
const PAGE = 240

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const query = $<HTMLInputElement>('q')
const grid = $<HTMLDivElement>('grid')
const count = $<HTMLSpanElement>('count')
const detail = $<HTMLElement>('detail')

/** The pack's bytes as text. Some servers send a `.gz` with Content-Encoding, so the browser has already inflated it. */
async function loadPack(): Promise<string> {
  const bytes = new Uint8Array(await (await fetch(packUrl)).arrayBuffer())
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b
  if (!gzipped) return new TextDecoder().decode(bytes)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

async function gzippedSize(text: string): Promise<number> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return (await new Response(stream).arrayBuffer()).byteLength
}

const icons = unpackIcons(await loadPack())
let hits: IconId[] = []
let shown = 0
let picked: IconId | null = null

function cell(id: IconId): HTMLButtonElement {
  const d = icons.get(id)!
  const button = document.createElement('button')
  button.dataset.id = id
  button.setAttribute('aria-pressed', String(id === picked))
  button.innerHTML = `${iconSvg(d, { size: '40px' })}<span></span><small>${d.length.toLocaleString()} B</small>`
  button.querySelector('span')!.textContent = id
  button.addEventListener('click', () => pick(id))
  return button
}

function showMore(): void {
  grid.querySelector('#more')?.remove()
  grid.append(...hits.slice(shown, shown + PAGE).map(cell))
  shown = Math.min(hits.length, shown + PAGE)
  if (shown < hits.length) {
    const more = document.createElement('button')
    more.id = 'more'
    more.textContent = `Show ${Math.min(PAGE, hits.length - shown)} more of ${(hits.length - shown).toLocaleString()}`
    more.addEventListener('click', showMore)
    grid.append(more)
  }
}

function search(): void {
  hits = query.value.trim() ? findIcons(icons.keys(), query.value) : [...icons.keys()]
  count.textContent = `${hits.length.toLocaleString()} of ${icons.size.toLocaleString()} icons`
  grid.replaceChildren()
  shown = 0
  showMore()
}

async function pick(id: IconId): Promise<void> {
  const d = icons.get(id)
  if (!d) return
  picked = id
  for (const b of grid.querySelectorAll<HTMLButtonElement>('button[data-id]')) b.setAttribute('aria-pressed', String(b.dataset.id === id))
  const author = ICON_AUTHORS[authorOf(id)]!
  detail.innerHTML = `<div class="big">${iconSvg(d, { size: '160px', label: id })}</div><dl>
    <dt>Id</dt><dd><code></code></dd>
    <dt>Author</dt><dd class="author"></dd>
    <dt>License</dt><dd><a href="${LICENSE_URLS[author.license]}" target="_blank" rel="noopener">${author.license}</a></dd>
    <dt>Path</dt><dd>${d.length.toLocaleString()} bytes</dd>
    <dt>Gzipped</dt><dd class="gz">measuring</dd>
  </dl><p>Quote the id in the game's icon table, then run the extract (docs/modules/icons.md).</p>`
  detail.querySelector('code')!.textContent = id
  const who = detail.querySelector('.author')!
  if (author.url) {
    const link = Object.assign(document.createElement('a'), { href: author.url, target: '_blank', rel: 'noopener', textContent: author.name })
    who.append(link)
  } else who.textContent = author.name
  detail.querySelector('.gz')!.textContent = `${(await gzippedSize(d)).toLocaleString()} bytes alone`
}

query.value = params.get('q') ?? ''
query.addEventListener('input', search)
search()
const start = params.get('id')
if (start) void pick(start as IconId)

Object.assign(window, { baker: { icons, find: (q: string) => findIcons(icons.keys(), q) } })
