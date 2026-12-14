/**
 * One request, one reply, over a worker: the page asks, the worker answers, in order or not. Errors
 * thrown in the worker come back as rejections with their message. Large arrays travel as
 * transferables, moved rather than copied.
 *
 *   // page                                          // worker
 *   const ask = requester<Job, Done>(new Worker(u))   respond<Job, Done>(self, (job) => ({ reply: work(job) }))
 *   const done = await ask(job)
 */

/** Either end of the channel: a `Worker`, a worker's own scope, or a `MessagePort`. */
export interface MessageEnd {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  /** A `MessagePort` delivers nothing until started; a worker has none. */
  start?(): void
}

type Envelope<T> = { readonly id: number } & ({ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string })

/** Asks the other end and resolves with its reply: each call one request, matched to its own reply. */
export function requester<Req, Res>(end: MessageEnd): (request: Req, transfer?: Transferable[]) => Promise<Res> {
  let next = 0
  const waiting = new Map<number, { resolve: (value: Res) => void; reject: (error: Error) => void }>()
  end.addEventListener('message', (event) => {
    const reply = event.data as Envelope<Res>
    const call = waiting.get(reply.id)
    if (!call) return
    waiting.delete(reply.id)
    if (reply.ok) call.resolve(reply.value)
    else call.reject(new Error(reply.error))
  })
  end.start?.()
  return (request, transfer = []) =>
    new Promise<Res>((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve, reject })
      end.postMessage({ id, request }, transfer)
    })
}

/**
 * Answers every request with `handle`'s reply, transferring what it lists. A throw, or a rejected
 * promise, goes back as the request's rejection.
 */
export function respond<Req, Res>(end: MessageEnd, handle: (request: Req) => { readonly reply: Res; readonly transfer?: Transferable[] } | Promise<{ readonly reply: Res; readonly transfer?: Transferable[] }>): void {
  end.addEventListener('message', (event) => {
    const { id, request } = event.data as { id: number; request: Req }
    Promise.resolve()
      .then(() => handle(request))
      .then(
        ({ reply, transfer = [] }) => end.postMessage({ id, ok: true, value: reply } satisfies Envelope<Res>, transfer),
        (error: unknown) => end.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies Envelope<Res>, []),
      )
  })
  end.start?.()
}
