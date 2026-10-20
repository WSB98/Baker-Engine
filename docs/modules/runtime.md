# runtime: the browser side, without a renderer

`baker-engine/runtime` · browser · `src/runtime/` · tests: `test/runtime.test.ts`

What every Baker game's client needs regardless of how it draws: a clock, an optional fixed-step loop, a store for UI, persisted settings, and a profiler. Imports `math` only (and Lit's types for the store's controller).

## FrameClock: one clock for everything that animates

```ts
const clock = new FrameClock()        // seconds, from performance.now()
clock.now()
clock.freeze(2.5)                     // every animation reading this clock holds at t = 2.5
clock.freeze(null)                    // back to real time
```

The rule: **nothing that animates reads `performance.now()` directly.** Tweens, the stage, and the GPU (through `stage.uniforms.uTime`) all read one `FrameClock`. Sound is the exception: the mixer schedules on wall time and the audio context's clock, so it keeps playing under a freeze. Freezing it pins every animation at once, which is how dev pages take deterministic screenshots and how a pause or replay scrubber works. Game rules never read it at all; time reaches the rules only as intents from the host.

The source is injectable (`new FrameClock(() => t)`), so tests drive it by hand.

## FixedStep and FixedLoop: for games that simulate continuously

Turn-based screens don't need a loop: the stage renders on demand. A game that simulates continuously (an overworld, real-time combat) does:

```ts
const loop = new FixedLoop({
  step: 1 / 60,                       // update rate, seconds
  update: (dt) => simulate(dt),       // always exactly `step`, however fast the display runs
  render: (alpha) => draw(alpha),     // alpha: how far into the next tick; draw lerp(previous, current, alpha)
})
loop.start()
loop.setRenderCap(60)                 // optional: at most 60 renders a second; updates unaffected
```

- **`FixedStep`** is the accumulator alone, with no browser: `advance(elapsedMs) -> { ticks, alpha }`. It snaps frame intervals within 0.3 ms of whole ticks (so a 60 Hz display never stutters 0-2-0-2), caps catch-up after a stall (default 5 ticks), and is tested in Node.
- **`FixedLoop`** is the `requestAnimationFrame` shell. Under a render cap it advances by exactly one period instead of snapping to now, so mixed frame intervals average the target (60 fps on a 165 Hz display, not 55). While the window is visible but unfocused it renders at 15 fps; hidden tabs need nothing, since the browser stops rAF.

Combining `FixedLoop` with the render-on-demand `Stage` is M2 work, designed when the pixel slice is its first user (see ROADMAP.md). Today they are separate: use one or the other.

## Store and StoreController: the client's one store

```ts
const store = new Store<ClientState>({ view: null, selected: null })
store.set({ selected: id })
const off = store.subscribe((s) => ...)

class Panel extends LitElement {
  private readonly ui = new StoreController(this, store)   // re-renders on every store change
  render() { return html`${this.ui.state.selected}` }
}
```

The latest view from the host plus a little local UI state. Lit components and the scene both read it; nothing else on the client holds game state. `set` merges a patch and notifies synchronously.

## Persisted: settings that survive a reload

```ts
const graphics = new Persisted('mygame-graphics', { quality: 'mid', fps: 0 }, (saved) =>
  defined({ quality: pick.oneOf(['low', 'mid', 'high'] as const)(saved.quality), fps: pick.oneOf([0, 30, 60] as const)(saved.fps) }),
)
graphics.get(); graphics.set({ quality: 'high' }); graphics.subscribe(...)
```

A small object in `localStorage`. The `read` function picks valid fields out of whatever was saved (an old shape, a hand edit) using the `pick` readers, so a bad value falls back to its default instead of breaking the page. Writes are debounced 150 ms (a dragged slider saves once), `save()` writes immediately (call it on `pagehide`), and a refused write (a private window) still keeps the value for the visit. One key per game, so two games on one origin don't share settings.

## Profiler: where the frame went

```ts
prof.fromQuery(location.search)        // ?prof enables; ?trace also draws a DevTools track
prof.setBudgets({ update: 2, render: 4 })
prof.begin('update'); ...; prof.end('update')
prof.count('drawCalls', n)
prof.frame()                           // once per frame
prof.snapshot()                        // { frames, interval, cpu, scopes, counters, over }; stats as avg/p50/p95/p99/max
```

Off by default, and every call returns on one boolean check, so instrumented hot paths cost nothing measurable in a release build. Windows are the last 240 frames (about four seconds). `over` lists scopes whose p95 exceeds their budget. Take snapshots a few times a second for an overlay, never per frame (each one sorts). With tracing on, scopes appear as a custom track in the DevTools Performance panel.

## Tests

`FixedStep`: whole ticks and alpha, the vsync snap, the catch-up cap. `FrameClock`: source, freeze, resume. `Store`: patch, notify, unsubscribe. `Profiler`: no cost while off, counters, budget overruns.

Not covered yet: `Persisted` runs in `dev/stage.html` (the mixer stores its levels with it) but has no unit test, since Node has no `localStorage`. `FixedLoop`'s browser shell is Spellbox's shipped code with its accumulator moved into the tested `FixedStep`; nothing in Baker runs the shell until the M2 slice does.
