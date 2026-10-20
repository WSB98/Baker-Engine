# pixel: pixel art as data

`baker-engine/pixel` · pure · `src/pixel/` · tests: `test/pixel.test.ts`

The seed of the 2D pixel preset (M2 in ROADMAP.md). Today it holds one thing, the authoring format from Spellbox, now decoding to the form a GPU draws.

## The format

A sprite frame is written in source as rows of glyphs, one character per pixel:

```ts
const SLIME = indexed(8, [
  '..1111',
  '.122221',
  '12233221',
  '12222221',
  '.111111',
])
```

- `.` is transparent. Any other glyph, `1-9`, `a-z`, `A-Z`, is a palette slot: 61 colors per palette.
- Rows may omit trailing transparency.
- Geometry is palette-free on purpose. One grid can wear many palettes (Spellbox's buildings share one grid across five), and layered sprites compose against a shared palette.

Why text: a sprite reads as a picture in code review, diffs line by line, needs no image pipeline, and halved Spellbox's minified asset size against its previous encoding (72.5 KB to 35.8 KB).

## API

- `indexed(width, rows): IndexedImage` decodes rows into `{ width, height, data: Uint8Array }`, row-major, where 0 is transparent and glyph `GLYPHS[i]` is index `i + 1`. It **throws** on an unknown glyph or an overlong row: both are authoring mistakes that would otherwise ship as silently missing pixels.
- `encodeRows(image): string[]` is the inverse, for an editor's export; trailing transparency is trimmed.
- `geometry(image)` gives Spellbox's older runtime form (rows of `x-<glyph>` keys, null where transparent), for code that hasn't moved to indices yet.
- `GLYPHS` is the glyph set in authoring order; an editor hands them out as new palette slots.

## Why indices

Spellbox bakes one bitmap per (sprite, frame, scale, flip, glow) and keys its cache on object identity, so every palette swap is another bake. On the GPU, an `IndexedImage` becomes an 8-bit texture and a palette becomes a row in a palette texture; the fragment shader looks the color up. Palette swaps, team colors, hit flashes, fades and palette cycling then cost a uniform or an attribute, and nothing is ever re-baked. That is the M2 plan; this module is the data side of it, ready now.

## What comes next (M2)

The pixel camera (integer-scaled virtual resolution), indexed-sprite textures and palettes, a sprite batcher as an `InstancedLayer` spec, tilemaps with chunking and invalidation, transitions, and the editor. See ROADMAP.md and `research/spellbox-inventory.md`.
