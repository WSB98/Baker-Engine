/**
 * What a player presses, as plain data: a game's action map is JSON, so a rebinding screen can
 * save it with `Persisted` and read it back.
 */

export type Binding =
  /** `KeyboardEvent.code`: the physical key, so WASD stays under the fingers on AZERTY. */
  | { readonly kind: 'key'; readonly code: string }
  /** `MouseEvent.button`: 0 left, 1 middle, 2 right, 3 and 4 the side buttons. */
  | { readonly kind: 'mouse'; readonly button: number }
  /** Each wheel notch is a press and never a hold (jump on the wheel, for bunny hops). */
  | { readonly kind: 'wheel'; readonly dir: 'up' | 'down' }
  /** A button of the standard gamepad mapping (0 A, 1 B, 2 X, 3 Y, ...). */
  | { readonly kind: 'pad'; readonly button: number }
  /** A stick or trigger axis pushed toward `sign`: held past `threshold` (0.5), analog in `axis()`. */
  | { readonly kind: 'padAxis'; readonly axis: number; readonly sign: 1 | -1; readonly threshold?: number }

export type ActionMap<A extends string> = { readonly [K in A]: readonly Binding[] }

/** Names players know: Source-style mouse numbers (left is Mouse 1, right Mouse 2), not DOM button indices. */
const MOUSE = ['Mouse 1', 'Mouse 3', 'Mouse 2', 'Mouse 4', 'Mouse 5']
const PAD = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'LS', 'RS', 'Up', 'Down', 'Left', 'Right', 'Home']
const STICK_AXES = [
  ['Left stick left', 'Left stick right'],
  ['Left stick up', 'Left stick down'],
  ['Right stick left', 'Right stick right'],
  ['Right stick up', 'Right stick down'],
]
const KEYS: Readonly<Record<string, string>> = {
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt', AltRight: 'Right Alt',
  MetaLeft: 'Left Meta', MetaRight: 'Right Meta',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Escape: 'Esc', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
}

const keyLabel = (code: string): string =>
  KEYS[code] ?? code.replace(/^Key(?=.$)|^Digit(?=.$)/, '').replace(/^Numpad/, 'Num ')

/** A short label for a rebinding screen: 'Space', 'W', 'Mouse 1', 'Wheel up', 'Pad A', 'Left stick up'. */
export function bindingLabel(b: Binding): string {
  switch (b.kind) {
    case 'key':
      return keyLabel(b.code)
    case 'mouse':
      return MOUSE[b.button] ?? `Mouse ${b.button + 1}`
    case 'wheel':
      return b.dir === 'up' ? 'Wheel up' : 'Wheel down'
    case 'pad':
      return `Pad ${PAD[b.button] ?? b.button}`
    case 'padAxis':
      return STICK_AXES[b.axis]?.[b.sign < 0 ? 0 : 1] ?? `Pad axis ${b.axis}${b.sign < 0 ? '-' : '+'}`
    default: {
      const never: never = b
      return never
    }
  }
}
