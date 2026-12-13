# math: easing, tweens, color

`baker-engine/math` · pure · `src/math/` · tests: `test/math.test.ts`

Small numeric helpers any layer (and any game) may use. Pure, no imports.

## ease.ts: one way to animate

Churn wrote `k * k * (3 - 2 * k)` six times across five files. This module is where that lives now, with one primitive that every animation in the engine reads:

```ts
interface Tween { start: number; seconds: number; ease?: Ease }
progress(tween, now): number   // 0 before start, eased 0..1 during, 1 after
done(tween, now): boolean
```

A tween keeps no time itself. It is a start and a duration, read against whatever clock the caller has: the stage clock on the CPU, or `uTime` on the GPU, where an `InstancedLayer` in ring mode stores exactly the same two numbers in its `aSpan` attribute. That symmetry is the point: a CPU glide and a GPU effect started at the same moment stay in step, and freezing the clock freezes both.

Curves: `linear`, `smoothstep` (the default: smooth start and stop), `easeOutCubic`, `easeInOutCubic`, `easeOutBack` (overshoots about 10% and settles: landings, pop-ins), and `outBack(overshoot)` for a chosen overshoot. Churn's table and pedestals land with `outBack(1.2)`, which is gentler; a test pins that equivalence so M1 can swap it in without changing a frame. Helpers: `clamp01`, `lerp`, and `nearestAngle(from, to)`, which returns the equivalent of `to` within half a turn of `from`, so a camera glide between angles never spins the long way round.

## color.ts: OKLCH at the edge

Colors are authored in OKLCH (`[lightness 0..1, chroma, hue degrees]`), where equal steps look equal, so palettes and team-color bands are easy to reason about. They are converted once, at the edge:
- `oklchToLinear(c)`: linear sRGB for Three's shaders and materials (clamped into gamut).
- `oklchCss(c)`: an `oklch(...)` string for CSS.
- `cssTokens(palette)`: a palette object as CSS custom properties (`navy700` becomes `--navy-700`), to set on `:root` so Lit components read the same palette the canvas does.

One palette object feeds both the canvas and the HTML, so they cannot drift. Spellbox kept two hand-synced copies (`Theme.ts` and `tokens.css`) and its docs record that they did drift.

## dtrig.ts: trigonometry that is the same everywhere

`Math.sin`, `cos`, `atan2` and friends are not specified to the last bit, and browser engines differ. A simulation that a server re-runs to check a client (prediction, replay-verified times) must give the same bits on V8, SpiderMonkey, JavaScriptCore and Node, so a pure layer that steps a world never calls them:

```ts
dsin(x)  dcos(x)  datan(x)  datan2(y, x)  wrapAngle(a)   // wrapAngle: into [-pi, pi)
```

They use only `+ - * /`, `floor`, `round` and `abs`, which IEEE 754 and the language pin exactly: a Cody-Waite reduction by pi/2 and Taylor kernels on [-pi/4, pi/4]. They are within 1e-12 of `Math` over the ranges a game uses, which no player can see; the point is that they are identical everywhere. Wave Dash's sim is the first user, and its architecture test bans the `Math` versions in its pure layers.

## Tests

`dtrig.test.ts`: pinned values (its own bits, not `Math`'s: `datan2(1, 2)` is one ulp off V8), agreement with `Math` across ranges and quadrants. `math.test.ts`: curves start at 0 and end at 1; `outBack(1.2)` equals Churn's curve; `progress` before, during and after; zero-length tweens; the short way round; OKLCH white and black; out-of-gamut clamping; token naming.
