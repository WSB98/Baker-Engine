import { describe, expect, test } from 'vitest'
import { CAPE_VERTEX } from '../src/art/cape'
import { ACTS, Cast } from '../src/art/cast'
import { BONE, BUILD, capeFrameOf, heightsOf, type Build } from '../src/art/figure'
import { CLOTH_VERTEX, hemLegsOf } from '../src/art/hem'
import { armFrameOf, HandClips, MOTIONS, packHand, REACH, SWINGS, type Equipment } from '../src/art/hands'
import { actPoseOf, apply, frameOf, LIMB, limbsOf, posedTexel, raisesOf, transpose, type Gait, type Vec3 } from '../src/art/limbs'
import { toonLook } from '../src/art/toon'
import { gustOf } from '../src/art/gust'
import { GUST_GLSL } from '../src/art/wind'

/**
 * The biped's pose is written three times: the cast's vertex shader (`cast.ts`), its CPU copy
 * (`limbsOf`, which a cape's lattice and the labs use) and the cape hook's rebuild of the limbs
 * (`CAPE_VERTEX`). With no GPU here, a small interpreter runs the shader's own text, the pose and the
 * hook's limbs together as a GPU would, and the limbs it makes are held to `limbsOf`'s.
 */

type Value = number | boolean | Vec | Mat | Value[]
interface Vec {
  readonly v: number[]
}
/** Column-major, as GLSL's: m[column * 3 + row]. */
interface Mat {
  readonly m: number[]
}
/** A float RGBA texture's texels, for `texelFetch`. */
interface Texture {
  readonly width: number
  readonly texels: readonly Vec[]
}
const textureOf = (data: Float32Array, width: number): Texture => ({ width, texels: Array.from({ length: data.length / 4 }, (_, i) => ({ v: [...data.subarray(i * 4, i * 4 + 4)] })) })
const isVec = (a: unknown): a is Vec => typeof a === 'object' && a !== null && 'v' in a
const isMat = (a: unknown): a is Mat => typeof a === 'object' && a !== null && 'm' in a

type Node =
  | { k: 'num'; v: number }
  | { k: 'id'; name: string }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'cond'; c: Node; a: Node; b: Node }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'idx'; a: Node; i: Node }
  | { k: 'dot'; a: Node; field: string }

type Stmt =
  | { k: 'block'; body: Stmt[] }
  | { k: 'decl'; type: string; names: { name: string; size: number; init: Node | null }[] }
  | { k: 'set'; op: string; target: Node; e: Node }
  | { k: 'if'; c: Node; a: Stmt; b: Stmt | null }
  | { k: 'for'; init: Stmt; c: Node; step: Stmt; body: Stmt }
  | { k: 'ret'; e: Node }
  | { k: 'fn'; name: string; params: Param[]; body: Stmt; returns: boolean }
  | { k: 'do'; e: Node }

/** A function's parameter; an `inout` one is copied back to the caller's variable when the call ends. */
interface Param {
  readonly name: string
  readonly inout: boolean
}

const TYPES = new Set(['float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'mat3'])

function tokens(src: string): string[] {
  const text = src.replace(/\/\/[^\n]*/g, '')
  return text.match(/\d+\.?\d*(?:e-?\d+)?|\.\d+|[A-Za-z_]\w*|\+\+|--|[+\-*/]=|==|!=|<=|>=|&&|\|\||\S/g) ?? []
}

class Parser {
  private at = 0
  constructor(private readonly t: string[]) {}
  private peek = (o = 0) => this.t[this.at + o]
  private next = () => this.t[this.at++]!
  private eat(s: string) {
    if (this.t[this.at] !== s) throw new Error(`expected ${s} at ${this.t.slice(this.at, this.at + 8).join(' ')}`)
    this.at++
  }
  get done() {
    return this.at >= this.t.length
  }

  stmt(): Stmt {
    const s = this.peek()!
    if (s === '{') {
      this.next()
      const body: Stmt[] = []
      while (this.peek() !== '}') body.push(this.stmt())
      this.next()
      return { k: 'block', body }
    }
    if (s === 'if') {
      this.next()
      this.eat('(')
      const c = this.expr()
      this.eat(')')
      const a = this.stmt()
      if (this.peek() === 'else') {
        this.next()
        return { k: 'if', c, a, b: this.stmt() }
      }
      return { k: 'if', c, a, b: null }
    }
    if (s === 'for') {
      this.next()
      this.eat('(')
      const init = this.simple()
      this.eat(';')
      const c = this.expr()
      this.eat(';')
      const step = this.simple()
      this.eat(')')
      return { k: 'for', init, c, step, body: this.stmt() }
    }
    if (s === 'return') {
      this.next()
      const e = this.expr()
      this.eat(';')
      return { k: 'ret', e }
    }
    if ((TYPES.has(s) || s === 'void') && this.peek(2) === '(') {
      this.next()
      const name = this.next()
      this.eat('(')
      const params: Param[] = []
      while (this.peek() !== ')') {
        const inout = this.peek() === 'inout'
        if (inout) this.next()
        this.next()
        params.push({ name: this.next(), inout })
        if (this.peek() === ',') this.next()
      }
      this.eat(')')
      return { k: 'fn', name, params, body: this.stmt(), returns: s !== 'void' }
    }
    const out = this.simple()
    this.eat(';')
    return out
  }

  /** A declaration, an assignment or an increment: what a statement or a `for`'s parts hold. */
  private simple(): Stmt {
    if (TYPES.has(this.peek()!) && /^[A-Za-z_]/.test(this.peek(1) ?? '')) {
      const type = this.next()
      const names: { name: string; size: number; init: Node | null }[] = []
      do {
        if (names.length) this.next()
        const name = this.next()
        let size = 0
        if (this.peek() === '[') {
          this.next()
          size = Number(this.next())
          this.eat(']')
        }
        let init: Node | null = null
        if (this.peek() === '=') {
          this.next()
          init = this.expr()
        }
        names.push({ name, size, init })
      } while (this.peek() === ',')
      return { k: 'decl', type, names }
    }
    const target = this.expr()
    if (this.peek() === ';') return { k: 'do', e: target }
    const op = this.next()
    if (op === '++' || op === '--') return { k: 'set', op: op[0] + '=', target, e: { k: 'num', v: 1 } }
    return { k: 'set', op, target, e: this.expr() }
  }

  expr(): Node {
    const c = this.binary(0)
    if (this.peek() !== '?') return c
    this.next()
    const a = this.expr()
    this.eat(':')
    return { k: 'cond', c, a, b: this.expr() }
  }

  private static readonly LEVELS = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/']]

  private binary(level: number): Node {
    if (level === Parser.LEVELS.length) return this.unary()
    let a = this.binary(level + 1)
    while (Parser.LEVELS[level]!.includes(this.peek()!)) {
      const op = this.next()
      a = { k: 'bin', op, a, b: this.binary(level + 1) }
    }
    return a
  }

  private unary(): Node {
    if (this.peek() === '-' || this.peek() === '!') {
      const op = this.next()
      return { k: 'un', op, a: this.unary() }
    }
    let a = this.atom()
    for (;;) {
      if (this.peek() === '.') {
        this.next()
        a = { k: 'dot', a, field: this.next() }
      } else if (this.peek() === '[') {
        this.next()
        const i = this.expr()
        this.eat(']')
        a = { k: 'idx', a, i }
      } else return a
    }
  }

  private atom(): Node {
    const s = this.next()
    if (s === '(') {
      const e = this.expr()
      this.eat(')')
      return e
    }
    if (/^[\d.]/.test(s)) return { k: 'num', v: Number(s) }
    if (this.peek() === '(') {
      this.next()
      const args: Node[] = []
      while (this.peek() !== ')') {
        args.push(this.expr())
        if (this.peek() === ',') this.next()
      }
      this.next()
      return { k: 'call', name: s, args }
    }
    return { k: 'id', name: s }
  }
}

const parse = (src: string): Stmt[] => {
  const p = new Parser(tokens(src))
  const out: Stmt[] = []
  while (!p.done) out.push(p.stmt())
  return out
}

const SWIZZLE: Record<string, number> = { x: 0, y: 1, z: 2, w: 3 }
const flat = (args: Value[]): number[] => args.flatMap((a) => (isVec(a) ? a.v : isMat(a) ? a.m : [a as number]))

/** Componentwise over vectors, a number broadcast to a vector's size. */
function each(args: Value[], f: (...n: number[]) => number): Value {
  const size = Math.max(...args.map((a) => (isVec(a) ? a.v.length : 1)))
  if (size === 1) return f(...(args as number[]))
  return { v: Array.from({ length: size }, (_, i) => f(...args.map((a) => (isVec(a) ? a.v[i]! : (a as number))))) }
}

function mulOf(a: Value, b: Value): Value {
  if (isMat(a) && isMat(b)) return { m: [0, 1, 2].flatMap((c) => (mulOf(a, { v: b.m.slice(c * 3, c * 3 + 3) }) as Vec).v) }
  if (isMat(a) && isVec(b)) return { v: [0, 1, 2].map((r) => a.m[r]! * b.v[0]! + a.m[3 + r]! * b.v[1]! + a.m[6 + r]! * b.v[2]!) }
  return each([a, b], (x, y) => x! * y!)
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const BUILTINS: Record<string, (...a: Value[]) => Value> = {
  sin: (a) => each([a], Math.sin),
  cos: (a) => each([a], Math.cos),
  sqrt: (a) => each([a], Math.sqrt),
  abs: (a) => each([a], Math.abs),
  acos: (a) => each([a], Math.acos),
  asin: (a) => each([a], Math.asin),
  fract: (a) => each([a], (x) => x! - Math.floor(x!)),
  floor: (a) => each([a], Math.floor),
  mod: (a, b) => each([a, b], (x, y) => x! - y! * Math.floor(x! / y!)),
  atan: (a, b) => (b === undefined ? each([a], Math.atan) : each([a, b], Math.atan2)),
  // A texture here is its texels, row after row (`texture` in the scope), each row `width` wide.
  texelFetch: (t, at) => {
    const { width, texels } = t as unknown as Texture
    const [x, y] = (at as Vec).v
    return texels[y! * width + x!]!
  },
  ivec2: (a, b) => ({ v: [a as number, b as number] }),
  min: (a, b) => each([a, b], Math.min),
  max: (a, b) => each([a, b], Math.max),
  clamp: (a, lo, hi) => each([a, lo, hi], (x, l, h) => Math.min(h!, Math.max(l!, x!))),
  mix: (a, b, t) => each([a, b, t], (x, y, s) => x! + (y! - x!) * s!),
  smoothstep: (a, b, v) => each([a, b, v], (x, y, s) => smooth(x!, y!, s!)),
  length: (a) => Math.hypot(...flat([a])),
  dot: (a, b) => flat([a]).reduce((sum, x, i) => sum + x * flat([b])[i]!, 0),
  cross: (a, b) => {
    const [x, y, z] = flat([a])
    const [u, v, w] = flat([b])
    return { v: [y! * w! - z! * v!, z! * u! - x! * w!, x! * v! - y! * u!] }
  },
  int: (a) => Math.trunc(a as number),
  float: (a) => a,
  vec2: (...a) => ({ v: a.length === 1 && !isVec(a[0]) ? [a[0] as number, a[0] as number] : flat(a).slice(0, 2) }),
  vec3: (...a) => ({ v: a.length === 1 && !isVec(a[0]) ? [0, 1, 2].map(() => a[0] as number) : flat(a).slice(0, 3) }),
  vec4: (...a) => ({ v: a.length === 1 && !isVec(a[0]) ? [0, 1, 2, 3].map(() => a[0] as number) : flat(a).slice(0, 4) }),
  mat3: (...a) => (a.length === 1 ? { m: [1, 0, 0, 0, 1, 0, 0, 0, 1].map((x) => x * (a[0] as number)) } : { m: flat(a) }),
  transpose: (a) => ({ m: [0, 1, 2].flatMap((c) => [0, 1, 2].map((r) => (a as Mat).m[r * 3 + c]!)) }),
}

class Scope {
  private readonly vars = new Map<string, Value>()
  constructor(private readonly up: Scope | null) {
    // The root holds GLSL's two boolean literals, read as names.
    if (!up) this.vars.set('true', true).set('false', false)
  }
  has(name: string): boolean {
    return this.vars.has(name) || (this.up?.has(name) ?? false)
  }
  get(name: string): Value {
    if (this.vars.has(name)) return this.vars.get(name)!
    if (!this.up) throw new Error(`no ${name}`)
    return this.up.get(name)
  }
  set(name: string, v: Value): void {
    if (this.vars.has(name) || !this.up?.has(name)) this.vars.set(name, v)
    else this.up.set(name, v)
  }
  declare(name: string, v: Value): void {
    this.vars.set(name, v)
  }
  root(): Scope {
    return this.up ? this.up.root() : this
  }
}

class Returned {
  constructor(readonly value: Value) {}
}

class Machine {
  readonly fns = new Map<string, { params: Param[]; body: Stmt; returns: boolean }>()

  run(stmts: readonly Stmt[], scope: Scope): void {
    for (const s of stmts) this.exec(s, scope)
  }

  private exec(s: Stmt, scope: Scope): void {
    switch (s.k) {
      case 'block':
        return this.run(s.body, new Scope(scope))
      case 'decl':
        for (const n of s.names) {
          const zero: Value = s.type.startsWith('vec') ? { v: new Array<number>(Number(s.type[3])).fill(0) } : s.type === 'mat3' ? { m: new Array<number>(9).fill(0) } : 0
          scope.declare(n.name, n.size ? Array.from({ length: n.size }, () => zero) : n.init ? this.eval(n.init, scope) : zero)
        }
        return
      case 'set': {
        const now = this.eval(s.e, scope)
        const value = s.op === '=' ? now : this.binary(s.op[0]!, this.eval(s.target, scope), now)
        return this.assign(s.target, value, scope)
      }
      case 'if':
        if (this.eval(s.c, scope)) this.exec(s.a, new Scope(scope))
        else if (s.b) this.exec(s.b, new Scope(scope))
        return
      case 'for': {
        const inner = new Scope(scope)
        for (this.exec(s.init, inner); this.eval(s.c, inner); this.exec(s.step, inner)) this.exec(s.body, new Scope(inner))
        return
      }
      case 'ret':
        throw new Returned(this.eval(s.e, scope))
      case 'fn':
        this.fns.set(s.name, { params: s.params, body: s.body, returns: s.returns })
        return
      case 'do':
        this.eval(s.e, scope)
        return
      default: {
        const never: never = s
        throw new Error(`${never}`)
      }
    }
  }

  private assign(target: Node, value: Value, scope: Scope): void {
    if (target.k === 'id') return scope.set(target.name, value)
    if (target.k === 'idx') {
      const list = this.eval(target.a, scope) as Value[]
      list[this.eval(target.i, scope) as number] = value
      return
    }
    if (target.k === 'dot') {
      const was = this.eval(target.a, scope) as Vec
      const v = [...was.v]
      const parts = flat([value])
      ;[...target.field].forEach((c, i) => (v[SWIZZLE[c]!] = parts[i]!))
      return this.assign(target.a, { v }, scope)
    }
    throw new Error(`cannot assign to ${target.k}`)
  }

  private binary(op: string, a: Value, b: Value): Value {
    switch (op) {
      case '+':
        return each([a, b], (x, y) => x! + y!)
      case '-':
        return each([a, b], (x, y) => x! - y!)
      case '*':
        return mulOf(a, b)
      case '/':
        return each([a, b], (x, y) => x! / y!)
      case '<':
        return (a as number) < (b as number)
      case '>':
        return (a as number) > (b as number)
      case '<=':
        return (a as number) <= (b as number)
      case '>=':
        return (a as number) >= (b as number)
      case '==':
        return a === b
      case '!=':
        return a !== b
      default:
        throw new Error(`no ${op}`)
    }
  }

  eval(e: Node, scope: Scope): Value {
    switch (e.k) {
      case 'num':
        return e.v
      case 'id':
        return scope.get(e.name)
      case 'un': {
        const a = this.eval(e.a, scope)
        return e.op === '!' ? !a : each([a], (x) => -x!)
      }
      case 'bin':
        if (e.op === '&&') return Boolean(this.eval(e.a, scope)) && Boolean(this.eval(e.b, scope))
        if (e.op === '||') return Boolean(this.eval(e.a, scope)) || Boolean(this.eval(e.b, scope))
        return this.binary(e.op, this.eval(e.a, scope), this.eval(e.b, scope))
      case 'cond':
        return this.eval(e.c, scope) ? this.eval(e.a, scope) : this.eval(e.b, scope)
      case 'call': {
        const args = e.args.map((a) => this.eval(a, scope))
        const fn = this.fns.get(e.name)
        if (!fn) {
          const builtin = BUILTINS[e.name]
          if (!builtin) throw new Error(`no function ${e.name}`)
          return builtin(...args)
        }
        // A function sees only its parameters and the globals (the root scope), as in GLSL.
        const inner = new Scope(scope.root())
        fn.params.forEach((p, i) => inner.declare(p.name, args[i]!))
        const back = () => fn.params.forEach((p, i) => p.inout && this.assign(e.args[i]!, inner.get(p.name), scope))
        try {
          this.exec(fn.body, inner)
        } catch (r) {
          if (r instanceof Returned) return back(), r.value
          throw r
        }
        if (fn.returns) throw new Error(`${e.name} returned nothing`)
        back()
        return 0
      }
      case 'idx':
        return (this.eval(e.a, scope) as Value[])[this.eval(e.i, scope) as number]!
      case 'dot': {
        const v = (this.eval(e.a, scope) as Vec).v
        const out = [...e.field].map((c) => v[SWIZZLE[c]!]!)
        return out.length === 1 ? out[0]! : { v: out }
      }
      default: {
        const never: never = e
        throw new Error(`${never}`)
      }
    }
  }
}

/** The text between two markers, the first included, the second not. */
function between(text: string, from: string, to: string): string {
  const a = text.indexOf(from)
  const b = text.indexOf(to, a)
  expect(a, from).toBeGreaterThanOrEqual(0)
  expect(b, to).toBeGreaterThan(a)
  return text.slice(a, b)
}

const shader = new Cast(toonLook(), { slots: { street: { count: 1, vertices: 100 } }, vertex: CAPE_VERTEX }).material.vertexShader
/** The pose's helpers, the pose up to the hook, and the hook's limbs (closing its open branch). */
const HELPERS = [
  ...(shader.match(/mat3 rot[XYZ]\(float a\) \{[^\n]*\}/g) ?? []),
  between(shader, '// gait.ts: begin', '// gait.ts: end'),
  between(shader, '// hands.ts: begin', '// hands.ts: end'),
  between(shader, '// acts: begin', '// acts: end'),
].join('\n')

/** The hands' clips the cases play, and what they carry: a sword at the left hip, a book at the belt, a staff on the back. */
const CLIPS = new HandClips(8)
const SWORD: Equipment = { hands: 1, hand: 'right', stow: 'hipL', size: 0.8, axis: 1.05, hold: 'ready', draw: MOTIONS.draw, put: MOTIONS.draw }
const BOOK: Equipment = { hands: 1, hand: 'left', stow: 'beltL', size: 0.25, axis: 0, hold: 'chest', draw: MOTIONS.quick, put: MOTIONS.quick }
const STAFF: Equipment = { hands: 2, hand: 'right', stow: 'back', size: 0.9, axis: Math.PI, hold: 'both', draw: MOTIONS.heavy, put: MOTIONS.heavy }
const HAND_CASES: Partial<Gait>[] = [
  // A sword held ready, walking; and drawn, reached for at 2.7.
  { stride: 0.6, phase: 0.7, hands: [packHand(0, 'ready', 1, 1), 0, 0, 0] },
  { stride: 0.3, phase: 1.9, hands: [packHand(CLIPS.drawOf(SWORD), 'ready', 0, 1), 2.4, 0, 0] },
  // A book taken from the belt in the left hand while the sword stays in the right.
  { hands: [packHand(0, 'ready', 1, 1), 0, packHand(CLIPS.drawOf(BOOK), 'chest', 0, 2), 2.45] },
  // A staff held in both hands, running; and put away on the back, half done at 2.7.
  { stride: 0.9, phase: 2.2, hands: [packHand(0, 'both', 3, 3), 0, 0, 0] },
  { hands: [packHand(CLIPS.putOf(STAFF), 'both', 3, 0), 2.1, 0, 0] },
  // A throw over the shoulder, let go at 2.7, and a strike with the sword in an act that owns the arms.
  { stride: 0.6, phase: 4.1, hands: [packHand(CLIPS.swingOf(SWINGS.throw, 'right'), 'none', 1, 0), 2.25, 0, 0] },
  { act: 3, beat: 4.3, hands: [packHand(CLIPS.swingOf(SWINGS.strike, 'right'), 'ready', 1, 1), 2.4, 0, 0] },
]
const CLIP_TEXTURE = textureOf(CLIPS.data, 3) as unknown as Value
const POSE = between(shader, 'vec3 legR = vec3(0.0), legL = vec3(0.0);', 'if (bone == 9 && gait.w < 0.5) {')
const HOOK = between(shader, 'if (bone == 9 && gait.w < 0.5) {', '// The column through the vertex') + '}'

/**
 * The pose with texel 8 (the act before, its beat, wading) read from `wasRow` and texel 9 (the posed
 * arms) from `posedRow` (the interpreter has no textures).
 */
const FADING = POSE.replaceAll('texelFetch(uRows, ivec2(8, id), 0)', 'wasRow').replaceAll('texelFetch(uRows, ivec2(9, id), 0)', 'posedRow')

/**
 * Texel 4 (its `w`, when the act last changed) and texel 8 (the act before and its beat, and wading)
 * as Cast writes them for a figure fading from `g.was`, or for one that never changed act; and the
 * posed arms, texel 2's raises and texel 9, as Cast writes them (`raisesOf`, `posedTexel`). Spread
 * after a row's own `arms`.
 */
const rowOfFade = (g: Gait): Record<string, Value> => ({
  more: { v: [1, 0, 0, g.was?.since ?? -1e6] },
  wasRow: { v: [g.was?.act ?? 0, g.was?.beat ?? 0, g.wade ?? 0, 0] },
  arms: { v: [...raisesOf(g), 0, 0] },
  posedRow: { v: posedTexel(g.posed) },
})

/** Runs the cast's pose and the cape hook's limbs for one cape vertex of a figure built `b`. */
function shaderLimbs(g: Gait, b: Build, time: number, act: number) {
  const frame = capeFrameOf(b)
  const machine = new Machine()
  const scope = new Scope(null)
  const values: Record<string, Value> = {
    uTime: time,
    gait: { v: [1, g.phase, g.stride, 0] },
    arms: { v: [g.armR, g.armL, 0, 0] },
    act: { v: [act, g.beat, 0, g.hip] },
    ...rowOfFade(g),
    cloth: { v: [-1, 0, 0, 0] },
    hands: { v: [...(g.hands ?? [0, 0, 0, 0])] },
    reach: { v: [...(g.reach ?? REACH)] },
    uHandClips: CLIP_TEXTURE,
    aShow: 0,
    aBone: BONE.cape,
    aPivot: { v: [frame.shoulderX, frame.shoulderY, frame.legX] },
    aPrint: { v: [frame.arms, frame.girth] },
    aBend: { v: [0.5, 0.5, 0] },
    p: { v: [0, 1.2, -0.2] },
    n: { v: [0, 0, -1] },
  }
  for (const [k, v] of Object.entries(values)) scope.declare(k, v)
  machine.run(parse(HELPERS), scope)
  machine.run(parse(`vec3 pivot = aPivot; ${FADING}`), scope)
  // The hook's own declarations stay in its branch: the arrays are declared out here to be read after.
  machine.run(parse(HOOK.replace(/vec3 ca\[8\];\s*vec3 cb\[8\];\s*float cr\[8\];/, '')), (() => {
    for (const name of ['ca', 'cb']) scope.declare(name, Array.from({ length: 8 }, () => ({ v: [0, 0, 0] })))
    scope.declare('cr', new Array<number>(8).fill(0))
    return scope
  })())
  const T = scope.get('T') as Mat
  return {
    torso: T,
    sink: scope.get('sink') as number,
    lie: scope.get('lie') as number,
    capsules: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
      a: (scope.get('ca') as Vec[])[i]!.v,
      b: (scope.get('cb') as Vec[])[i]!.v,
      radius: (scope.get('cr') as number[])[i]!,
    })),
  }
}

describe("the biped's pose, written three times", () => {
  const gait = (over: Partial<Gait>, b: Build): Gait => ({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: 0, beat: 0, hip: heightsOf(b).hip, reach: armFrameOf(b), ...over })
  const BUILDS: Record<string, Build> = {
    reference: BUILD,
    'broad, long-armed and short-legged': { ...BUILD, girth: 1.3, arms: 1.15, legs: 0.85, shoulders: 1.2 },
  }
  const CASES: Partial<Gait>[] = [
    {},
    { stride: 0.6, phase: 0.7 },
    { stride: 0.3, phase: 2.9, armR: 0.5, armL: -0.2 },
    // A run, a sprint, and a run carrying (gait.ts): the run's legs, arms and lean.
    { stride: 0.9, phase: 1.3 },
    { stride: 1.4, phase: 4.0 },
    { stride: 1.15, phase: 5.6, act: 3 },
    // Wading (gait.ts `wade`): half and whole, walking (mid swing, the knee's fold) and running, and
    // carrying; standing still in the water, which lifts nothing.
    { stride: 0.3, phase: 0.1, wade: 0.5 },
    { stride: 0.6, phase: -0.4, wade: 1 },
    { stride: 0.2, phase: 2.6, wade: 1 },
    { stride: 0.9, phase: 5.9, wade: 1 },
    { stride: 1.15, phase: 0.2, wade: 0.5 },
    { stride: 0.3, phase: 0.6, wade: 1, act: 3 },
    { wade: 1, act: 1, beat: 2 },
    ...ACTS.map((_, act) => ({ act, beat: 1.3 + act, stride: act === 1 ? 0.2 : 0, phase: 1.1 })),
    // Standing idle at beats whose spells hold each gesture at these times: arms folded (1.5), a
    // hand to the chin (2), hands clasped (4), and arms folded then out at a spell's end (4.5).
    ...[1.5, 2, 4, 4.5].map((beat) => ({ act: 1, beat })),
    // Getting up, at 2.7 s: 0.2, 0.5, 0.8 and 1.05 s into it (knees drawn, rocking over, crouched, standing).
    ...[0.2, 0.5, 0.8, 1.05].map((into) => ({ act: 22, beat: into - 2.7 })),
    // Things in hand (hands.ts): held, drawn, put away, thrown and struck with.
    ...HAND_CASES,
    // Arms the game poses (Actor.posed): a rower on a bench, both hands forward on an oar; one arm
    // posed walking (the other keeps the walk's swing); a posed arm holding a thing (the hold takes it
    // over); an act that owns the arms (posing does nothing); part way up from the ground, the arms
    // freed by part; and easing from a thrust onto a bench.
    { act: 21, beat: 0.7, posed: { right: [1.1, 0.35, 0.9], left: [0.95, 0.3, 1.2] } },
    { stride: 0.6, phase: 0.7, posed: { left: [0.6, -0.2, 0.4] } },
    { ...HAND_CASES[0], posed: { right: [0.8, 0.1, 0.5], left: [0.3, 0.4, 1.4] } },
    { act: 13, beat: 0.9, posed: { right: [1.1, 0.35, 0.9] } },
    { act: 22, beat: 1.05 - 2.7, posed: { right: [1.1, 0.35, 0.9], left: [0.95, 0.3, 1.2] } },
    { act: 21, beat: -2.6, was: { act: 13, beat: -1.9, since: 2.6 }, posed: { right: [1.4, 0.2, 0.7], left: [1.4, 0.2, 0.7] } },
    // A change of act at 2.6 s, eased in over ACT_FADE: before it at 0 (the old pose alone), 0.1 s
    // into it at 2.7, long done at 11.4. A goalie into its guard, the fallen and the struck back to
    // idle, a throw that ends a carry, a sitter onto a cart, a tumbler landing walking, and the fallen
    // getting up and going on standing.
    ...[
      [1, 17],
      [16, 1],
      [16, 22],
      [22, 1],
      [18, 1],
      [3, 0],
      [8, 21],
      [20, 1],
    ].map(([from, to]) => ({ act: to!, beat: -2.6, was: { act: from!, beat: -1.9, since: 2.6 }, stride: to === 1 ? 0.2 : 0, phase: 0.4 })),
  ]

  test('the interpreter reads the hook and the pose it rebuilds from', () => {
    expect(HOOK).toContain('ca[4 + k * 2]')
    expect(HELPERS).toContain('if (what == 10)')
    expect(POSE).toContain('actPose(int(was.x + 0.5)')
    expect(HELPERS).toContain('mat3 rotZ(float a)')
  })

  for (const [name, b] of Object.entries(BUILDS)) {
    test(`the cast's shader and the cape's hook make the limbs limbsOf makes: ${name}`, () => {
      const f = frameOf(b)
      for (const over of CASES) {
        for (const time of [0, 2.7, 11.4]) {
          const g = gait(over, b)
          const cpu = limbsOf(g, f, time, CLIPS)
          const gpu = shaderLimbs(g, b, time, g.act)
          const label = `${JSON.stringify(over)} at ${time}`
          // The body's turn about the hips: row-major here, column-major there.
          for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) expect(gpu.torso.m[c * 3 + r]!, label).toBeCloseTo(cpu.torso[r * 3 + c]!, 5)
          // The act's sink, which `handAt` takes off as the shader does (the walk's drop is the same function).
          expect(actPoseOf(g, time).sink, label).toBeCloseTo(gpu.sink, 5)
          // And its turn over backward about the feet (the fallen, one getting up), which comes after too.
          expect(actPoseOf(g, time).lie, label).toBeCloseTo(gpu.lie, 5)
          // The hook's limbs are in the upper body's frame, as the cape is; limbsOf's in the figure's.
          const back = transpose(cpu.torso)
          const local = (p: readonly number[]): Vec3 => {
            const q = apply(back, [p[0]!, p[1]! - g.hip, p[2]!])
            return [q[0], q[1] + g.hip, q[2]]
          }
          cpu.capsules.forEach((cap, i) => {
            const shown = gpu.capsules[i]!
            for (const [mine, theirs] of [
              [local(cap.a), shown.a],
              [local(cap.b), shown.b],
            ] as const)
              for (let k = 0; k < 3; k++) expect(theirs[k]!, `${label}, capsule ${i}`).toBeCloseTo(mine[k]!, 3)
            expect(shown.radius, `${label}, capsule ${i}`).toBeCloseTo(cap.radius, 4)
          })
        }
      }
    })
  }

  // A fourth copy: the hem's part of the cloth hook rebuilds the legs too, in the hips' frame.
  const cloth = new Cast(toonLook(), { slots: { street: { count: 1, vertices: 100 } }, vertex: CLOTH_VERTEX }).material.vertexShader
  const HEM_LEGS = between(cloth, 'if (bone == 10 && gait.w < 0.5) {', '    vec2 ho =') + '}'
  test("the hem's hook makes the legs limbsOf makes", () => {
    expect(between(cloth, 'vec3 legR = vec3(0.0), legL = vec3(0.0);', 'if (bone == 9 && gait.w < 0.5) {')).toBe(POSE)
    for (const [name, b] of Object.entries(BUILDS)) {
      const f = frameOf(b)
      const frame = capeFrameOf(b)
      for (const over of CASES) {
        for (const time of [0, 2.7]) {
          const g = gait(over, b)
          const cpu = limbsOf(g, f, time, CLIPS)
          const machine = new Machine()
          const scope = new Scope(null)
          const values: Record<string, Value> = {
            uTime: time,
            gait: { v: [1, g.phase, g.stride, 0] },
            arms: { v: [g.armR, g.armL, 0, 0] },
            act: { v: [g.act, g.beat, 0, g.hip] },
            ...rowOfFade(g),
            cloth: { v: [-1, 0, 0, 0] },
            hands: { v: [...(g.hands ?? [0, 0, 0, 0])] },
            reach: { v: [...(g.reach ?? REACH)] },
            uHandClips: CLIP_TEXTURE,
            aShow: 0,
            aBone: BONE.hem,
            aPivot: { v: [0, 0.98, frame.legX] },
            aPrint: { v: [0, frame.girth] },
            aBend: { v: [0.5, 0.5, 0] },
            p: { v: [0, 0.6, 0.2] },
            n: { v: [0, 0, 1] },
          }
          for (const [k, v] of Object.entries(values)) scope.declare(k, v)
          machine.run(parse(HELPERS), scope)
          machine.run(parse(`vec3 pivot = aPivot; ${FADING}`), scope)
          for (const n of ['la', 'lb', 'sa', 'sb']) scope.declare(n, Array.from({ length: 6 }, () => ({ v: [0, 0, 0] })))
          scope.declare('lr', new Array<number>(6).fill(0))
          machine.run(parse(HEM_LEGS.replace(/vec3 la\[6\];\s*vec3 lb\[6\];\s*float lr\[6\];\s*vec3 sa\[6\];\s*vec3 sb\[6\];/, '')), scope)
          const label = `${name}, ${JSON.stringify(over)} at ${time}`
          // Thighs and shins are limbsOf's own; the feet and the legs standing straight, hemLegsOf's.
          const { posed, standing } = hemLegsOf(cpu, g.hip)
          expect(posed[0]).toEqual(cpu.capsules[LIMB.thighR])
          expect(posed[4]).toEqual(cpu.capsules[LIMB.shinL])
          for (const [legs, a, b] of [
            [posed, 'la', 'lb'],
            [standing, 'sa', 'sb'],
          ] as const)
            legs.forEach((cap, k) => {
              for (const [mine, theirs] of [
                [cap.a, (scope.get(a) as Vec[])[k]!.v],
                [cap.b, (scope.get(b) as Vec[])[k]!.v],
              ] as const)
                for (let c = 0; c < 3; c++) expect(theirs[c]!, `${label}, ${a} ${k}`).toBeCloseTo(mine[c]!, 3)
              expect((scope.get('lr') as number[])[k]!, `${label}, leg ${k}`).toBeCloseTo(cap.radius, 4)
            })
        }
      }
    }
  })
})

// The wind's gusts are written twice too: `GUST_GLSL`, which grass, trees, flags, capes and hems read,
// and `gustOf`, a cape lattice's and the labs' copy.
test('the gust field in GLSL is gustOf', () => {
  const machine = new Machine()
  const scope = new Scope(null)
  machine.run(parse(GUST_GLSL), scope)
  for (const [x, z, time, toX, toZ] of [
    [0, 0, 0, 1, 0],
    [3, -7, 2.5, 0.86, 0.51],
    [-41, 18, 13.7, -0.2, 0.9],
    [120, 260, 301.2, 0, -3],
    [5, 5, 1, 0, 0],
  ] as const) {
    const here = new Scope(scope)
    here.declare('at', { v: [x, z] })
    here.declare('to', { v: [toX, toZ] })
    here.declare('time', time)
    machine.run(parse('float g = gustOf(at, time, to);'), here)
    // The GLSL takes its constants to 5 places.
    expect(here.get('g') as number, `${x}, ${z} at ${time}`).toBeCloseTo(gustOf(x, z, time, toX, toZ), 4)
  }
})
