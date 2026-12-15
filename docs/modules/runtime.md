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

**Frame time.** `hold(at)` pins `now()` to a frame's animation-frame timestamp until the next `hold` (null goes back to the source). The `Stage` holds each frame's timestamp while its loop runs, so every pose in a frame, and every motion started between frames, reads the instant the display shows rather than whenever a callback happened to run (that wobbles by milliseconds, which a fast pan shows as judder). A held time never runs backwards past a time already read. Added 2026-10-20.

## Pacing: rates a display can actually show

A browser shows frames only on display refreshes, so a rate that doesn't divide the refresh evenly can't be held: "30 fps" on a 144 Hz display is a frame every 4.8 refreshes, which comes out as every fifth (28.8 fps, measured in Churn) or an uneven 4-5 judder. `pacing.ts` makes every rate a whole divisor of the measured refresh instead:

```ts
divisor(144, 30)                       // 5: refreshes per frame for a target rate (nearest whole); 0 fps means every refresh
cadence(60, 144)                       // 72: the rate a target actually gets
due(t, last, n, period)                // render this tick? every refresh (n 1) always; slower rates with half a refresh of slack
const meter = new RefreshMeter()       // starts at 60 Hz
meter.sample(timestampSeconds)         // every animation frame, rendered or not; returns the period
meter.pause()                          // the loop stopped: the next timestamp starts a new gap
```

`RefreshMeter` takes the median of the last 31 gaps between 0.25 and 50 ms (the floor is under any display, so an uncapped benchmark with vsync off is measured too), so a long task or a dropped frame doesn't move it, and a window dragged to another monitor (or a battery saver halving the rate) is picked up within a few dozen frames. The `Stage` and `FixedLoop` both pace through it. Added 2026-10-20 (Churn's visual and performance pass).

## FixedStep and FixedLoop: for games that simulate continuously

Turn-based screens don't need a loop: the stage renders on demand. A game that simulates continuously (an overworld, real-time combat) does:

```ts
const loop = new FixedLoop({
  step: 1 / 60,                       // update rate, seconds
  update: (dt) => simulate(dt),       // always exactly `step`, however fast the display runs
  render: (alpha) => draw(alpha),     // alpha: how far into the next tick; draw lerp(previous, current, alpha)
})
loop.start()
loop.setRenderCap(60)                 // optional: renders at the nearest even fraction of the display (72 on 144 Hz); updates unaffected
```

- **`FixedStep`** is the accumulator alone, with no browser: `advance(elapsedMs) -> { ticks, alpha }`. It snaps frame intervals within 0.3 ms of whole ticks (so a 60 Hz display never stutters 0-2-0-2), caps catch-up after a stall (default 5 ticks), and is tested in Node.
- **`FixedLoop`** is the `requestAnimationFrame` shell. Under a render cap it renders on every nth refresh, n a whole divisor of the measured rate (`pacing.ts`), so every frame lasts the same; until 2026-10-20 it mixed intervals to average the target, which is judder by design. While the window is visible but unfocused it renders at 15 fps (as an even fraction too); hidden tabs need nothing, since the browser stops rAF.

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
prof.mark('park.throw')                // an event a spike might line up with: counted as mark:<name>, a DevTools marker when tracing
prof.report()                          // the snapshot cut to a few lines: fps, intervals, cpu, the 8 worst scopes, counters per frame
```

`report()` is the one to read from a script or an agent (`--do "eval:JSON.stringify(churn.prof.report())"` in Churn). Its counters are per-frame averages: the `Stage` counts one `why:<reason>` per rendered frame, so `why:ambient: 0.9` means nine frames in ten were drawn only for ambient motion; marks are reported apart, as events a second (`marks`). A counter first seen mid-window counts as zero on the frames before it. The park marks `park.throw`, `park.shake`, `bun.hop` and `ads.upload`, and scopes `park.walkers`, `park.hopper`, `park.sync`, `park.canopy` and `park.viewability`.

Off by default, and every call returns on one boolean check, so instrumented hot paths cost nothing measurable in a release build. Windows are the last 240 frames (about four seconds). `over` lists scopes whose p95 exceeds their budget. Take snapshots a few times a second for an overlay, never per frame (each one sorts). With tracing on, scopes appear as a custom track in the DevTools Performance panel.

## The desktop seam: assets, storage and workers

Three small pieces so a game can later run in a desktop shell (Electron or Tauri) without its own code knowing where its files, saves and work live (ARCHITECTURE.md, decisions log, 2026-12-14). Ensonya RTS is the first user of all three.

- **`Assets`** (`assets.ts`): files by id (`flag:torrek`), not by path. `register(id, url)` says where one is (the bundler's URL in the browser; a shell's own under the same id), `ids(prefix)` lists them, `image(id)` decodes one once and keeps it, `bytes(id)` fetches one once. An id never registered is a rejection naming it, not a 404.
- **`TextStore`** (`storage.ts`): the three methods of `localStorage` a game uses (`getItem`, `setItem`, `removeItem`) as a type a shell can implement over its own files. `browserStore()` is local storage, or null where the browser refuses it (reading it at all can throw); `memoryStore()` lasts as long as the page, for tests and throwaway games. `Persisted` still takes a `Storage`.
- **`requester` and `respond`** (`worker.ts`): one request, one reply, over a `Worker`, a worker's own scope or a `MessagePort`. Each request carries an id, so replies may come back in any order; a throw or rejection in the worker comes back as the request's rejection with its message; `transfer` lists arrays to move rather than copy. No pool and no protocol beyond that: a game makes the workers it needs. A worker that fails to load fires `error` on the `Worker`, which the requester doesn't see: listen for it (Ensonya falls back to building on the page).

## Panel limits and idle clips: for a game's UI

Two small pieces from Ensonya RTS's bar and panel (its `docs/research/2026-12-15-information-ui.md`), added 2026-12-15.

- **`panelLimits` and `panelHeight`** (`limits.ts`, pure): a panel docked between what sits above it and below it has three sizes, `peek`, `card` and `tall`. `panelLimits(height, { above, below, gap }, { peek, card })` gives each size's height in a window that tall (`tall` is what the window leaves; `card` the smaller of the game's card and `tall`; a window too short for more still gets the peek). `panelHeight(size, content, limits)` is the content's height clamped to the size asked for, so a panel grows only when asked and shrinks to its content by itself.
- **`IdleClips`** (`clips.ts`): plays a small picture's idle clips (a blink every few seconds, a sneeze every few minutes), each at its own rate, one at a time. A clip due while another plays, or while `may()` says no (by default `idleAllowed`: the page hidden or reduced motion asked for), waits for its next turn, so nothing is owed after a hidden tab. `clips` lists only the clips the picture has; `play(clip)` refuses one it lacks, as it refuses one while another plays. It holds one timer between clips and asks for no frames: the picture is DOM, so the game's Stage is never woken. `random`, `now` and `timers` can be handed in for tests. **`flipStrip(strip, { from, frames, ms }, width)`** steps a strip of equal frames through one clip with the Web Animations API (`transform` in `steps()`, composited with no layout or paint) and back to frame 0.

Neither reads a `FrameClock`: they move UI, not the scene, on the compositor's time.

## Tests

`ui-kit.test.ts`: the limits at 900, 720, 600 and 200 px tall and the clamp; idle clips at their rates, one at a time, skipped while busy or not allowed with nothing owed, one timer held, refused while one plays. `FixedStep`: whole ticks and alpha, the vsync snap, the catch-up cap. `FrameClock`: source, freeze, resume, a held frame time that never runs backwards. Pacing: whole divisors (28.8 for "30" on 144 Hz, 72 for "60"), the refresh meter through jitter, long tasks and a pause. `Store`: patch, notify, unsubscribe. `Profiler`: no cost while off, counters, budget overruns, marks and the report. The seam (`test/seam.test.ts`): a memory store, ids to URLs and the latest registration winning, bytes read once (a `data:` URL), unknown ids refused, replies matched to requests when they cross, errors carried back, transferred arrays moved.

Not covered yet: `Persisted` runs in `dev/stage.html` (the mixer stores its levels with it) but has no unit test, since Node has no `localStorage`. `FixedLoop`'s browser shell is Spellbox's shipped code with its accumulator moved into the tested `FixedStep`; nothing in Baker runs the shell until the M2 slice does.
