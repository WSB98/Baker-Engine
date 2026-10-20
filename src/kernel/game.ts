/**
 * The contract every Baker game's rules implement: one pure reducer and one per-viewer projection.
 * Hosts (local Worker, server room), bots, replays and server-side verification are written
 * against this shape, never against a particular game.
 */

/** The reducer's answer: the next state and what happened, or a typed refusal. It never throws on bad input. */
export type Applied<State, Event, Reason> =
  | { readonly ok: true; readonly state: State; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: Reason }

export interface GameRules<Init, State, Actor, Intent, Event, Reason, Viewer, View> {
  /**
   * Bumped whenever a rules change would replay an old log differently. A save records it, and
   * replay refuses a save from another version rather than silently diverging.
   */
  readonly version: number
  /** The starting state. All randomness comes from `init` (a seed), never from the environment. */
  create(init: Init): State
  apply(state: State, actor: Actor, intent: Intent): Applied<State, Event, Reason>
  /** What one viewer may see: no RNG state, nothing hidden from them. Clients only ever receive this. */
  view(state: State, viewer: Viewer): View
}

export type LogEntry<Actor, Intent> = readonly [actor: Actor, intent: Intent]

/** The intent log is the save: saves, replays, bug repros and determinism tests are one format. */
export interface SaveFile<Init, Actor, Intent> {
  readonly version: number
  readonly init: Init
  readonly log: readonly LogEntry<Actor, Intent>[]
}

/** The rules a replay needs: everything but the projection. */
type Replayable<Init, State, Actor, Intent> = Pick<GameRules<Init, State, Actor, Intent, unknown, unknown, never, unknown>, 'version' | 'create' | 'apply'>

/**
 * Rebuilds the state a save describes. A log only ever holds accepted intents, so a rejection
 * means a corrupt save or a rules change: it throws, naming the entry.
 */
export function replay<Init, State, Actor, Intent>(rules: Replayable<Init, State, Actor, Intent>, save: SaveFile<Init, Actor, Intent>): State {
  if (save.version !== rules.version) throw new Error(`save is rules v${save.version}, rules are v${rules.version}`)
  return save.log.reduce((state, [actor, intent], i) => {
    const r = rules.apply(state, actor, intent)
    if (!r.ok) throw new Error(`log entry ${i} (${JSON.stringify(intent)} from ${JSON.stringify(actor)}) rejected: ${String(r.reason)}`)
    return r.state
  }, rules.create(save.init))
}
