/**
 * A private, mutable copy of state for one reducer call. Rejecting just drops the draft, so a
 * half-applied intent can never leak, and the caller's state is never mutated.
 */
export type Draft<T> = T extends object ? { -readonly [K in keyof T]: Draft<T[K]> } : T

/**
 * Game state is plain JSON data by contract, so a JSON round trip is a faithful deep copy.
 * It costs a full serialize per call: cheap at turn-based sizes, measure before using it at 60 Hz
 * on a large world.
 */
export const draft = <T>(state: T): Draft<T> => JSON.parse(JSON.stringify(state)) as Draft<T>
