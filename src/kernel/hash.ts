/**
 * FNV-1a over JSON. Game state is plain data built in a deterministic key order (records filled
 * in sorted-id order), so equal states hash equal in every runtime: the determinism check.
 */
export function stateHash(state: unknown): string {
  const text = JSON.stringify(state)
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
