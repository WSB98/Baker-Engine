import type { ReactiveController, ReactiveControllerHost } from 'lit'

/**
 * The client's one store: the latest view from the host plus a little local UI state. Lit
 * components and the scene both subscribe; nothing else on the client holds game state.
 */
export class Store<State extends object> {
  private current: State
  private readonly listeners = new Set<(state: State) => void>()

  constructor(initial: State) {
    this.current = initial
  }

  get state(): State {
    return this.current
  }

  set(patch: Partial<State>): void {
    this.current = { ...this.current, ...patch }
    for (const listener of this.listeners) listener(this.current)
  }

  subscribe(listener: (state: State) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** Re-renders a Lit component whenever its store changes. */
export class StoreController<State extends object> implements ReactiveController {
  private off: () => void = () => {}

  constructor(
    private readonly host: ReactiveControllerHost,
    private readonly store: Store<State>,
  ) {
    host.addController(this)
  }

  get state(): State {
    return this.store.state
  }

  hostConnected(): void {
    this.off = this.store.subscribe(() => this.host.requestUpdate())
  }

  hostDisconnected(): void {
    this.off()
  }
}
