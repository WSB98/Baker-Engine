import { describe, expect, test } from 'vitest'
import { bindingLabel, Input, InputState, isTextEntry, type ActionMap, type Binding } from '../src/input'

type Action = 'jump' | 'left' | 'right' | 'back' | 'forward' | 'slide'

const MAP: ActionMap<Action> = {
  jump: [{ kind: 'key', code: 'Space' }, { kind: 'wheel', dir: 'down' }, { kind: 'pad', button: 0 }],
  left: [{ kind: 'key', code: 'KeyA' }, { kind: 'padAxis', axis: 0, sign: -1 }],
  right: [{ kind: 'key', code: 'KeyD' }, { kind: 'padAxis', axis: 0, sign: 1 }],
  back: [{ kind: 'key', code: 'KeyS' }, { kind: 'padAxis', axis: 1, sign: 1 }],
  forward: [{ kind: 'key', code: 'KeyW' }, { kind: 'padAxis', axis: 1, sign: -1 }],
  slide: [{ kind: 'mouse', button: 2 }, { kind: 'padAxis', axis: 4, sign: 1, threshold: 0.8 }],
}

const fresh = () => new InputState(MAP, { deadzone: 0.2, sensitivity: 0.01 })
const pad = (axes: number[], pressed: number[] = []) => ({
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
})

describe('presses and holds', () => {
  test('a press latches across frames until sample(), even after release', () => {
    const input = fresh()
    input.keyDown('Space')
    input.keyUp('Space')
    // Three render frames read it before the sim ticks.
    for (let frame = 0; frame < 3; frame++) expect(input.pressed('jump')).toBe(true)
    expect(input.held('jump')).toBe(false)
    input.sample()
    expect(input.pressed('jump')).toBe(false)
  })

  test('held lasts while down; pressed is only the going down', () => {
    const input = fresh()
    input.keyDown('Space')
    expect([input.held('jump'), input.pressed('jump')]).toEqual([true, true])
    input.sample()
    input.keyDown('Space') // auto-repeat
    expect([input.held('jump'), input.pressed('jump')]).toEqual([true, false])
    input.keyUp('Space')
    expect(input.held('jump')).toBe(false)
  })

  test('a second binding of a held action is not a new press', () => {
    const input = fresh()
    input.keyDown('Space')
    input.sample()
    input.pad(pad([], [0]))
    expect(input.pressed('jump')).toBe(false)
    input.keyUp('Space')
    expect(input.held('jump')).toBe(true)
  })

  test('each wheel notch is a press and never a hold', () => {
    const input = fresh()
    input.wheel('up')
    expect(input.pressed('jump')).toBe(false)
    input.wheel('down')
    expect([input.held('jump'), input.pressed('jump')]).toEqual([false, true])
    input.sample()
    input.keyDown('Space')
    input.sample()
    input.wheel('down') // a notch while the key is held still jumps
    expect(input.pressed('jump')).toBe(true)
  })

  test('mouse buttons hold and press like keys', () => {
    const input = fresh()
    input.mouseDown(2)
    expect([input.held('slide'), input.pressed('slide')]).toEqual([true, true])
    input.mouseUp(2)
    expect(input.held('slide')).toBe(false)
  })

  test('an axis bound as a button holds past its threshold', () => {
    const input = fresh()
    input.pad(pad([0, 0, 0, 0, 0.7]))
    expect(input.held('slide')).toBe(false)
    input.pad(pad([0, 0, 0, 0, 0.9]))
    expect([input.held('slide'), input.pressed('slide')]).toEqual([true, true])
    input.pad(null) // disconnected
    expect(input.held('slide')).toBe(false)
  })
})

describe('axes and sticks', () => {
  test('keys and analog combine, each side its strongest binding, within -1..1', () => {
    const input = fresh()
    input.keyDown('KeyD')
    expect(input.axis('left', 'right')).toBe(1)
    input.pad(pad([1, 0]))
    expect(input.axis('left', 'right')).toBe(1)
    input.keyDown('KeyA')
    expect(input.axis('left', 'right')).toBe(0)
    input.keyUp('KeyA')
    input.keyUp('KeyD')
    input.pad(pad([-0.6, 0]))
    expect(input.axis('left', 'right')).toBeCloseTo(-0.5)
  })

  test('stick up is forward for an axis bound with sign -1', () => {
    const input = fresh()
    input.pad(pad([0, -1]))
    expect(input.axis('back', 'forward')).toBe(1)
    expect(input.stick(0)).toEqual({ x: 0, y: -1 })
  })

  test('the stick deadzone is radial and rescaled', () => {
    const input = fresh()
    input.pad(pad([0.1, 0.1, 0, 0]))
    expect(input.stick(0)).toEqual({ x: 0, y: 0 })
    // Off straight but past the deadzone: keeps its direction rather than snapping onto an axis.
    input.pad(pad([0.6, 0.15]))
    const { x, y } = input.stick(0)
    expect(y / x).toBeCloseTo(0.25)
    expect(Math.hypot(x, y)).toBeCloseTo((Math.hypot(0.6, 0.15) - 0.2) / 0.8)
    input.pad(pad([0, 0, 1, 1]))
    expect(Math.hypot(input.stick(1).x, input.stick(1).y)).toBeCloseTo(1)
  })
})

describe('look', () => {
  test('accumulates mouse movement in radians until taken', () => {
    const input = fresh()
    input.mouseMove(10, -4)
    input.mouseMove(5, 2)
    const look = input.takeLook()
    expect(look.dx).toBeCloseTo(0.15)
    expect(look.dy).toBeCloseTo(-0.02)
    expect(input.takeLook()).toEqual({ dx: 0, dy: 0 })
  })

  test('invertY and sensitivity apply live', () => {
    const input = fresh()
    input.invertY = true
    input.sensitivity = 0.5
    input.mouseMove(0, 2)
    expect(input.takeLook()).toEqual({ dx: 0, dy: -1 })
  })
})

describe('rebinding and release', () => {
  test('rebind swaps the keys and is never a press', () => {
    const input = fresh()
    input.keyDown('KeyC')
    input.rebind('jump', [{ kind: 'key', code: 'KeyC' }])
    expect([input.held('jump'), input.pressed('jump')]).toEqual([true, false])
    expect(input.map.jump).toEqual([{ kind: 'key', code: 'KeyC' }])
    expect(input.binds('KeyC')).toBe(true)
    expect(input.binds('Space')).toBe(false)
    input.keyUp('KeyC')
    input.keyDown('Space')
    expect(input.held('jump')).toBe(false)
  })

  test('rebinding does not touch the map it was given', () => {
    const input = fresh()
    input.rebind('jump', [])
    expect(MAP.jump).toHaveLength(3)
  })

  test('releaseAll lets go of keys, buttons, pad, presses and look', () => {
    const input = fresh()
    input.keyDown('KeyW')
    input.mouseDown(2)
    input.pad(pad([0.9, 0]))
    input.mouseMove(3, 3)
    input.releaseAll()
    expect(input.held('forward') || input.held('slide') || input.pressed('forward')).toBe(false)
    expect(input.axis('left', 'right')).toBe(0)
    expect(input.takeLook()).toEqual({ dx: 0, dy: 0 })
    // A key held through the release counts again from its next keydown.
    input.keyDown('KeyW')
    expect(input.pressed('forward')).toBe(true)
  })
})

describe('isTextEntry', () => {
  const el = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable }) as unknown as EventTarget

  test('fields and editable content are text entry; the page and the canvas are not', () => {
    expect(['INPUT', 'TEXTAREA', 'SELECT'].map((t) => isTextEntry(el(t)))).toEqual([true, true, true])
    expect(isTextEntry(el('DIV', true))).toBe(true)
    expect(isTextEntry(el('CANVAS'))).toBe(false)
    expect(isTextEntry(el('BODY'))).toBe(false)
    expect(isTextEntry(undefined)).toBe(false)
  })
})

describe('Input on a page', () => {
  /**
   * Just enough page for `Input`: Node's EventTarget stands in for the window, the document and the
   * canvas, and `lock()` plays the browser granting or leaving pointer lock.
   */
  function page(options: { lockedMouse?: boolean } = {}) {
    const win = new EventTarget()
    const doc = Object.assign(new EventTarget(), { defaultView: win, pointerLockElement: null as unknown, exitPointerLock() {} })
    const canvas = Object.assign(new EventTarget(), { ownerDocument: doc, requestPointerLock() {} })
    const input = new Input(canvas as unknown as HTMLElement, MAP, options)
    const fire = (on: EventTarget, type: string, fields: object) => on.dispatchEvent(Object.assign(new Event(type), fields))
    return {
      input,
      lock: (on: boolean) => {
        doc.pointerLockElement = on ? canvas : null
        doc.dispatchEvent(new Event('pointerlockchange'))
      },
      click: (button: number) => fire(canvas, 'mousedown', { button }),
      release: (button: number) => fire(win, 'mouseup', { button }),
      wheel: (deltaY: number) => fire(canvas, 'wheel', { deltaY, preventDefault() {} }),
    }
  }

  test('by default a click counts, locked or not (the game decides)', () => {
    const p = page()
    p.click(2)
    expect(p.input.pressed('slide')).toBe(true)
    p.input.dispose()
  })

  // Found 2026-11-18 in Wave Dash: the click that grabs the mouse also fired the game's mouse binding.
  test('with lockedMouse, clicks and the wheel count only while the pointer is locked', () => {
    const p = page({ lockedMouse: true })
    p.click(2)
    p.wheel(120)
    expect(p.input.pressed('slide')).toBe(false)
    expect(p.input.pressed('jump')).toBe(false)
    p.lock(true)
    p.click(2)
    p.wheel(120)
    expect(p.input.held('slide')).toBe(true)
    expect(p.input.pressed('jump')).toBe(true)
    // Releases always count: unlocking with the button down never leaves it held.
    p.release(2)
    expect(p.input.held('slide')).toBe(false)
    p.input.dispose()
  })
})

describe('bindingLabel', () => {
  test('names players know', () => {
    const bindings: readonly Binding[] = [
      { kind: 'key', code: 'Space' },
      { kind: 'key', code: 'KeyW' },
      { kind: 'key', code: 'Digit1' },
      { kind: 'key', code: 'ShiftLeft' },
      { kind: 'key', code: 'Numpad4' },
      { kind: 'key', code: 'F5' },
      { kind: 'mouse', button: 0 },
      { kind: 'mouse', button: 2 },
      { kind: 'wheel', dir: 'up' },
      { kind: 'pad', button: 0 },
      { kind: 'pad', button: 7 },
      { kind: 'padAxis', axis: 1, sign: -1 },
      { kind: 'padAxis', axis: 5, sign: 1 },
    ]
    expect(bindings.map(bindingLabel)).toEqual([
      'Space', 'W', '1', 'Left Shift', 'Num 4', 'F5', 'Mouse 1', 'Mouse 2', 'Wheel up', 'Pad A', 'Pad RT', 'Left stick up', 'Pad axis 5+',
    ])
  })
})
