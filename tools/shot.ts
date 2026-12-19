/**
 * Drive a dev page in headless Chrome and screenshot it, in real time:
 *   node tools/shot.ts <page> [out.png] [query] [--wait 3000] [--size 1400x820] [--do step]...
 *   node tools/shot.ts dev/stage.html shots/stage.png "view=top" --wait 4000
 *   node tools/shot.ts index.html --do wait:2000 --do click:700,400 --do shot:shots/after.png
 *   node tools/shot.ts dev/loaf.html --size 512x512 --scale 2 --do wait:1500 --do frames:shots/loaf,0,3,30
 * Steps run in order after the page loads:
 *   wait:ms  click:x,y  down:x,y  move:x,y  up:x,y  drag:x1,y1,x2,y2  shot:path
 *   key:<key>  hold:<key>,<ms>   a key press, or a key held down (keys: a character, or Space, Enter, Escape, Tab, ArrowUp...)
 *   click@:<js> drag@:<js> down@:<js> move@:<js> up@:<js>   the same, with coordinates from a page expression (may await)
 *   eval:<js>                  prints the JSON result of an expression
 *   sample:<ms>,<count>,<js>   evaluates count times, ms apart, and prints the results as one array
 *   frames:<dir>,<from>,<to>,<fps>   awaits the page's frame(t) (a PNG data URL) for each t, saving dir/0000.png...
 *                              Deterministic and alpha-preserving, unlike shot: the page renders each moment itself.
 *   record:<dir>[,<seconds>]   screencasts real time into dir/0000.jpg..., plus dir/frames.txt, an ffmpeg concat
 *                              list carrying each frame's true duration (frames arrive unevenly under swiftshader).
 *                              Without seconds it records while the following steps run, until stop (or the end).
 *   stop                       ends a recording
 * With no steps it waits `--wait` ms and shoots to out.png. Needs the dev server (npm run dev).
 * Drives Chrome over the DevTools protocol with Node's built-in WebSocket, so no dependency.
 * Real time, not --virtual-time-budget: virtual time stalls on pages with live timers.
 * Env: CHROME (browser binary), PORT (dev server port, default 5180).
 * --timeout ms (default 180000, 0 for none) ends a run that hangs: Chrome is closed and the run fails
 * with "timed out". Chrome and its child processes are always closed, and its profile removed.
 * WebGL draws on the machine's GPU (ANGLE on D3D11 on Windows). --swiftshader draws it on the CPU
 * instead, as every run did before 2026-12-18: a near view of Ensonya there took 14 cores. With no GPU
 * for WebGL the run falls back to SwiftShader by itself and says so in one line.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    wait: { type: 'string', default: '3000' },
    size: { type: 'string', default: '1400x820' },
    scale: { type: 'string', default: '1' },
    // The whole run's limit, ms (0 for none): a page that never answers ends the run instead of hanging it.
    timeout: { type: 'string', default: '180000' },
    // WebGL on the CPU (SwiftShader) rather than the GPU: for a machine without one, or to match old shots.
    swiftshader: { type: 'boolean', default: false },
    do: { type: 'string', multiple: true, default: [] },
  },
})
const [page, out, query = ''] = positionals
if (!page) throw new Error('usage: node tools/shot.ts <page> [out.png] [query] [--wait ms] [--size WxH] [--swiftshader] [--do step]...')
const steps = values.do.length ? values.do : [`wait:${values.wait}`, `shot:${out ?? 'shot.png'}`]
// Git Bash hands scripts paths like /c/Users/..., which Node on Windows reads as \c\Users\... on the current
// drive, quietly creating a stray folder at the drive root. Refuse them before anything is written.
for (const step of steps) {
  const [kind, path = ''] = [step.slice(0, step.indexOf(':')), step.slice(step.indexOf(':') + 1).split(',')[0]]
  if (process.platform === 'win32' && ['shot', 'frames', 'record'].includes(kind) && /^\/[a-z](\/|$)/i.test(path)) {
    throw new Error(`${kind}: "${path}" is a Git Bash path, which Node would write under ${path.slice(0, 2)} at the drive root. Use a relative path or a Windows one (pwd -W prints it).`)
  }
}
const [width, height] = values.size.split('x').map(Number) as [number, number]
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const url = `http://localhost:${process.env.PORT ?? 5180}/${page}?capture&${query}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * How WebGL is drawn. On the GPU by default (the owner, 2026-12-18: "Yes, GPU by default"): SwiftShader
 * rasterises on the CPU, and a page that draws every refresh took 14 of a 20-thread machine's cores.
 */
const GPU = [...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu', '--ignore-gpu-blocklist']
const CPU = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
/** A WebGL renderer that draws on the CPU: Chrome's own fallback, or the OS's software driver. */
const SOFTWARE = /swiftshader|basic render|llvmpipe|software/i
/** The WebGL renderer the page would get, or '' with no WebGL at all. */
const RENDERER = `(() => {
  const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl')
  if (!gl) return ''
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
})()`

const profile = mkdtempSync(join(tmpdir(), 'baker-shot-'))
const portFile = join(profile, 'DevToolsActivePort')
// Set by `launch` below, before anything reads them.
let browser!: ChildProcess
let exited!: Promise<void>
const launch = (onCpu: boolean) => {
  browser = spawn(chrome, [
    // Port 0: Chrome picks a free port and writes it to DevToolsActivePort, so several runs can overlap.
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars',
    ...(onCpu ? CPU : GPU), `--window-size=${width},${height}`,
    // Pages may make sound; a scripted run plays it through the real pipeline but never out loud.
    '--mute-audio', 'about:blank',
  ], { stdio: 'ignore' })
  const started = browser
  exited = new Promise<void>((resolve) => started.once('exit', () => resolve()))
}
launch(values.swiftshader)
/** Ends Chrome and every process it started: on Windows a plain kill ends only the first, and the rest hold the profile. */
const killBrowser = () => {
  if (browser.exitCode !== null || browser.signalCode !== null) return
  if (process.platform === 'win32' && browser.pid !== undefined) spawnSync('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { stdio: 'ignore' })
  else browser.kill()
}
/** Why the run was stopped from outside its steps, once it was. */
let stopped: string | null = null
const timeoutMs = Number(values.timeout)
const watchdog =
  timeoutMs > 0
    ? setTimeout(() => {
        stopped = `timed out after ${timeoutMs / 1000} s`
        killBrowser()
      }, timeoutMs)
    : undefined

let onEvent: ((method: string, params: Record<string, unknown>) => void) | null = null
/** Finds the running Chrome's page and opens the DevTools connection to it. */
async function connect() {
  let target: { webSocketDebuggerUrl: string } | undefined
  for (let i = 0; i < 50 && !target && !stopped; i++) {
    await sleep(100)
    if (!existsSync(portFile)) continue
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0]
    target = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((r) => r.json() as Promise<{ type: string; webSocketDebuggerUrl: string }[]>)
      .then((list) => list.find((t) => t.type === 'page'))
      .catch(() => undefined)
  }
  if (!target) throw new Error(stopped ?? 'Chrome did not expose a page target')

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r, reject) => ((ws.onopen = r), (ws.onerror = reject)))
  let next = 1
  const pending = new Map<number, { resolve: (result: Record<string, unknown>) => void; reject: (error: Error) => void; method: string }>()
  ws.onmessage = (e) => {
    const msg = JSON.parse(String(e.data)) as { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string } }
    if (msg.id !== undefined) {
      const call = pending.get(msg.id)
      pending.delete(msg.id)
      // A refused command (a screenshot while the page navigates, say) is an error, not an empty result.
      if (msg.error) call?.reject(new Error(`${call.method}: ${msg.error.message}`))
      else call?.resolve(msg.result ?? {})
    } else if (msg.method) onEvent?.(msg.method, msg.params ?? {})
  }
  // Chrome gone (the timeout, a crash): everything waiting on it fails now rather than never.
  ws.onclose = () => {
    for (const call of pending.values()) call.reject(new Error(stopped ?? `Chrome closed the connection during ${call.method}`))
    pending.clear()
  }
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) return reject(new Error(stopped ?? `Chrome closed the connection before ${method}`))
      const id = next++
      pending.set(id, { resolve, reject, method })
      ws.send(JSON.stringify({ id, method, params }))
    })
  return { ws, send }
}

try {
  let { ws, send } = await connect()
  if (!values.swiftshader) {
    const probe = (await send('Runtime.evaluate', { expression: RENDERER, returnByValue: true })) as { result?: { value?: string } }
    const renderer = probe.result?.value ?? ''
    if (!renderer || SOFTWARE.test(renderer)) {
      console.log(`shot: no GPU for WebGL here (${renderer || 'no WebGL'}), so drawing with SwiftShader on the CPU`)
      ws.close()
      killBrowser()
      await exited
      // The new Chrome writes its own port; the old file must not be read for it.
      rmSync(portFile, { force: true })
      launch(true)
      ;({ ws, send } = await connect())
    }
  }
  const mouse = (type: string, x: number, y: number) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  let recording: { dir: string; frames: { file: string; at: number }[] } | null = null
  const stopRecording = async () => {
    if (!recording) return
    const { dir, frames } = recording
    recording = null
    await send('Page.stopScreencast')
    onEvent = null
    // Screencast frames can arrive slightly out of order; list them by capture time so no duration goes negative.
    const ordered = [...frames].sort((a, b) => a.at - b.at)
    const list = ordered.map((f, i) => `file '${f.file}'\nduration ${((ordered[i + 1]?.at ?? f.at + 1 / 30) - f.at).toFixed(4)}`)
    writeFileSync(join(dir, 'frames.txt'), `${list.join('\n')}\n`)
    const span = ordered.length ? ordered.at(-1)!.at - ordered[0]!.at : 0
    console.log(`${dir} (${frames.length} frames over ${span.toFixed(1)} s)`)
  }
  const keyEvent = (type: 'keyDown' | 'keyUp', key: string) => {
    const named: Record<string, [key: string, code: string, vk: number]> = {
      Space: [' ', 'Space', 32], Enter: ['Enter', 'Enter', 13], Escape: ['Escape', 'Escape', 27], Tab: ['Tab', 'Tab', 9],
      ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowRight: ['ArrowRight', 'ArrowRight', 39], ArrowDown: ['ArrowDown', 'ArrowDown', 40],
    }
    const upper = key.toUpperCase()
    const [k, code, vk] = named[key] ?? [key, /\d/.test(key) ? `Digit${key}` : `Key${upper}`, upper.charCodeAt(0)]
    return send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && k.length === 1 ? { text: k } : {}) })
  }
  const evaluate = async (expression: string) => {
    const r = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as {
      result?: { value?: unknown }
      exceptionDetails?: { text: string; exception?: { description?: string } }
    }
    if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
    return r.result?.value
  }

  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: Number(values.scale), mobile: false })
  await send('Page.navigate', { url })
  for (const step of steps) {
    const at = step.includes(':') ? step.indexOf(':') : step.length
    const [kind, arg] = [step.slice(0, at), step.slice(at + 1)]
    const computed = kind.endsWith('@') ? ((await evaluate(arg)) as number[]) : null
    const nums = () => computed ?? arg.split(',').map(Number)
    const pointer = { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[kind.replace('@', '')]
    if (kind === 'wait') await sleep(Number(arg))
    else if (kind === 'key') {
      await keyEvent('keyDown', arg)
      await keyEvent('keyUp', arg)
    } else if (kind === 'hold') {
      const [key, ms] = arg.split(',') as [string, string]
      await keyEvent('keyDown', key)
      await sleep(Number(ms))
      await keyEvent('keyUp', key)
    }
    else if (pointer) {
      const [x, y] = nums() as [number, number]
      await mouse(pointer, x, y)
    } else if (kind === 'click' || kind === 'click@') {
      const [x, y] = nums() as [number, number]
      await mouse('mouseMoved', x, y)
      await mouse('mousePressed', x, y)
      await mouse('mouseReleased', x, y)
    } else if (kind === 'drag' || kind === 'drag@') {
      const [x1, y1, x2, y2] = nums() as [number, number, number, number]
      await mouse('mouseMoved', x1, y1)
      await mouse('mousePressed', x1, y1)
      for (let i = 1; i <= 10; i++) {
        await sleep(16)
        await mouse('mouseMoved', x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10)
      }
      await mouse('mouseReleased', x2, y2)
    } else if (kind === 'eval') console.log(JSON.stringify(await evaluate(arg)))
    else if (kind === 'sample') {
      const [ms, count] = arg.split(',', 2).map(Number) as [number, number]
      const expression = arg.split(',').slice(2).join(',')
      const samples: unknown[] = []
      for (let i = 0; i < count; i++) {
        samples.push(await evaluate(expression))
        await sleep(ms)
      }
      console.log(JSON.stringify(samples))
    } else if (kind === 'shot') {
      const { data } = (await send('Page.captureScreenshot', { format: 'png' })) as { data: string }
      mkdirSync(dirname(arg), { recursive: true })
      writeFileSync(arg, Buffer.from(data, 'base64'))
      console.log(arg)
    } else if (kind === 'frames') {
      const [dir, from, to, fps] = arg.split(',') as [string, string, string, string]
      const count = Math.round((Number(to) - Number(from)) * Number(fps))
      mkdirSync(dir, { recursive: true })
      for (let i = 0; i < count; i++) {
        const png = (await evaluate(`frame(${Number(from) + i / Number(fps)})`)) as string
        writeFileSync(join(dir, `${String(i).padStart(4, '0')}.png`), Buffer.from(png.split(',')[1]!, 'base64'))
      }
      console.log(`${dir} (${count} frames)`)
    } else if (kind === 'record') {
      const [dir, seconds] = arg.split(',') as [string, string | undefined]
      mkdirSync(dir, { recursive: true })
      const frames: { file: string; at: number }[] = []
      onEvent = (method, p) => {
        if (method !== 'Page.screencastFrame') return
        const file = `${String(frames.length).padStart(4, '0')}.jpg`
        writeFileSync(join(dir, file), Buffer.from(p.data as string, 'base64'))
        frames.push({ file, at: (p.metadata as { timestamp: number }).timestamp })
        void send('Page.screencastFrameAck', { sessionId: p.sessionId })
      }
      await send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 })
      recording = { dir, frames }
      if (seconds) {
        await sleep(Number(seconds) * 1000)
        await stopRecording()
      }
    } else if (kind === 'stop') await stopRecording()
    else throw new Error(`unknown step ${step}`)
  }
  await stopRecording()
  ws.close()
} finally {
  clearTimeout(watchdog)
  killBrowser()
  await Promise.race([exited, sleep(5000)])
  // Chrome can hold its profile a moment after exiting (Windows reports EPERM or EBUSY), so retry; a
  // profile still held is left behind with a warning, never an error that hides the run's own result.
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (error) {
    console.warn(`shot: left the browser profile ${profile}: ${(error as Error).message}`)
  }
}
