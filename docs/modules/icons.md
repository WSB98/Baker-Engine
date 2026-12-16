# icons: game icons as path data

`baker-engine/icons` · pure (but `lit.ts`) · `src/icons/` · tests: `test/icons.test.ts` · tool: `tools/icons.ts` · dev page: `dev/icons.html`

Baker carries the game-icons.net library (4,168 icons by 35 artists, CC BY 3.0, two artists CC0) as
one packed file, and a game ships only the icons it picks. Every icon is one filled path on a
512-unit square, so an icon is its path string: recolored by CSS through `currentColor`, crisp at
any size, and no image requests. The full set (2.74 MB gzipped) never reaches a game's download: a
build step copies the picked paths into a small module of the game's own.

Extracted from two games that each did part of this: Spellbox keeps the download for its sprite
catalog's icon browser (`sprites.html`) and inlines a few paths in `src/renderer/Icons.ts`; Wave
Dash's `tools/icons.ts` copies its picks into `src/client/game-icons.ts`. Ensonya RTS is the first
game on this module.

## What is in the folder

| File | What it is |
|---|---|
| `icon.ts` | `IconId`, `IconSet`, `iconPath`, `iconSvg`, `isIconId`, `isPathData`, `ICON_VIEWBOX` |
| `authors.ts` | `ICON_AUTHORS` (name, link, license per author folder), `LEFT_OUT`, `creditsOf`, `creditLine` |
| `pack.ts` | the packed format: `packIcons`, `unpackIcons`, `pathOfSvg`, `findIcons`, `idsIn` |
| `lit.ts` | `baker-engine/icons/lit`: `iconTemplate`, `iconPathTemplate` |
| `game-icons.pack.gz` | the whole set, packed and gzipped |
| `LICENSE-game-icons.txt` | the download's own license file, byte for byte |

`icon.ts`, `authors.ts` and `pack.ts` compile in `tsconfig.pure.json` (no DOM) and have only type
imports between them, so `tools/icons.ts` loads them directly in Node. `lit.ts` is the one file that
imports a package (`lit`), on its own subpath so nothing else loads Lit.

## Using icons in a game

Four steps: find the icons, quote their ids in one table, extract, draw.

1. **Find them.** Open `dev/icons.html` (search by words in `author/name`, pick one for its author,
   license and bytes), or search from a terminal:

   ```
   node node_modules/baker-engine/tools/icons.ts find crown
   lorc/crown                                         1488 bytes,   555 gzipped
   ```

2. **Quote the ids in one table** of the game's own. Any quoted `'author/name'` whose author is in
   the set counts as a pick:

   ```ts
   // src/ui/icon-table.ts
   import type { IconName } from './icons.gen'
   export const ICON = { gold: 'lorc/crown', wood: 'delapouite/wood-pile' } as const satisfies Record<string, IconName>
   ```

3. **Extract** the picks into the game's module, through an npm script so it is one command:

   ```json
   "icons": "node node_modules/baker-engine/tools/icons.ts extract src/ui/icon-table.ts --out src/ui/icons.gen.ts"
   ```

   The tool prints each icon's bytes (its path, and gzipped on its own) and the file's total. Add
   `--check` in a test or gate: it exits 1 when the generated file no longer matches the table. The
   table can import types from the generated file, because the tool reads the table as text.

4. **Draw them:**

   ```ts
   import { ICONS } from './icons.gen'
   import { iconSvg } from 'baker-engine/icons'
   import { iconTemplate } from 'baker-engine/icons/lit'

   el.innerHTML = iconSvg(ICONS[ICON.gold], { size: '20px' })       // markup
   html`<button>${iconTemplate(ICONS[ICON.gold], { label: 'Gold' })}</button>`   // Lit
   svg`<svg viewBox="0 0 512 512">${iconPathTemplate(ICONS[ICON.gold])}</svg>`  // inside your own SVG
   ```

   The path carries `fill="currentColor"` and `stroke="none"`, so a page's own rules for its `svg`
   elements (a stroked icon family's `fill: none`) leave it alone: recolor it with CSS `color`.
   Without a `label` the icon is decoration (`aria-hidden`); with one it is `role="img"` with that
   name. `iconPath(set, id)` throws on an id the set doesn't hold, which only happens when the
   extract is out of date.

The generated module exports `ICONS` (id to path), `IconName` (its keys) and `ICON_CREDITS` (every
author of those icons, with link and license). Unused exports are dropped by the bundler.

## What an icon costs

Measured over the whole set: a path's median is 1,297 bytes (mean 1,523; 90 percent between 299 and
3,584; the largest 23,800). Gzipped on its own, the median is 616 bytes (90 percent between 168 and
1,586). Icons gzipped together save a little: twenty picked at random were 13.2 kB gzipped in one
file. Prefer the simpler of two icons that read the same; `find` and the dev page show the bytes.
A game with a tight first download imports the generated module dynamically, so the icons arrive
just after the first frame.

## Credits

CC BY 3.0 requires naming each author whose icon ships. `ICON_CREDITS` in the generated module, or
`creditsOf(ids)` and `creditLine(ids)`, list them:

```
Icons made by Delapouite and Lorc, from https://game-icons.net, under CC BY 3.0.
```

game-icons.net asks for "Icons made by {author}" with a link to the site, on a credits page or in a
game's menu. The two CC0 authors (Viscious Speed, Zeromancer) need no credit, but listing them is
harmless and keeps one rule.

## The pack and how to rebuild it

`game-icons.pack.gz` is gzipped text: the line `baker-icons 1`, then one line per icon, `author/name`,
a tab, and its path data exactly as the downloaded SVG holds it, sorted by id. 6.4 MB of text, 2.74 MB
gzipped. gzip because Node (`zlib`) and every browser (`DecompressionStream`) read it without a
dependency; brotli would save 0.3 MB but browsers can't decode it in script.

To rebuild from a new download:

1. Download the SVG archive from game-icons.net (white on transparent) and unzip it.
2. Read its `icons/license.txt`. For any new author folder, add a row to `ICON_AUTHORS` with the
   license it states, or to `LEFT_OUT` with why. `pack` refuses an author with neither.
3. `node tools/icons.ts pack <unzipped>/icons/ffffff/transparent/1x1`, then
   `node tools/icons.ts verify <same folder>`: every downloaded path must be in the pack byte for byte.
4. Copy `icons/license.txt` over `src/icons/LICENSE-game-icons.txt`, and update the counts here and
   in `docs/PROVENANCE.md`.

`pathOfSvg` refuses an SVG that is not one untransformed path on the 512 grid, since reducing it to a
path string would draw it differently. Every icon in the 2026-03-29 download passes.

## What is left out

`various-artists` (2 icons, `infinity` and `salmon`): the folder names no author, so a game could not
credit one as CC BY requires. The download is otherwise whole.

## Tests and checks

`test/icons.test.ts`:
- four downloaded SVGs (`test/fixtures/icons/`, byte copies, one of them from the left-out folder)
  round-trip through `packIcons` and `unpackIcons`, and the shipped pack holds each byte for byte;
- the pack holds 4,168 icons and every author has a license on record;
- the packer and unpacker refuse bad ids, paths that are not plain path data, duplicates and other
  files; `iconSvg` refuses them too, so markup built from an icon can't carry anything else;
- the extract writes only the quoted icons with their credits, and `--check` sees a stale file.

`node tools/icons.ts verify <folder>` checks the whole set against a download: run on 2026-12-16
against the download and Spellbox's copy, 0 differ.
