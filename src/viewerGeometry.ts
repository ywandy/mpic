export interface Point { x: number; y: number }
export interface Size { width: number; height: number }

export interface Area extends Size, Point {
  windowWidth: number
  windowHeight: number
  density: number
  light: boolean
}

export type Input =
  | { type: 'resize'; area: Area }
  | { type: 'fit' }
  | { type: 'actual'; point?: Point }
  | { type: 'peek'; on: boolean; point?: Point }
  | { type: 'scale'; factor: number; point?: Point }
  | { type: 'pan'; x: number; y: number }

export interface Snapshot {
  frame?: Size & { left: number; top: number }
  zoom: number
  fitted: boolean
  actual: boolean
  loading: boolean
  failed: boolean
  native: boolean
  fallback: boolean
}

// A later Tauri invocation must never overtake an earlier pan, scale or open.
export function inputQueue(opened: Promise<void>, submit: (inputs: Input[]) => Promise<void>, fail: () => void) {
  const pending: Input[] = []
  let busy = true
  let closed = false
  function flush() {
    if (closed || busy || !pending.length) return
    busy = true
    void submit(pending.splice(0, 256)).then(ready, reject)
  }
  function ready() { busy = false; flush() }
  function reject() { if (!closed) { closed = true; fail() } }
  void opened.then(ready, reject)
  return {
    push(input: Input) { if (!closed) { pending.push(input); flush() } },
    close() { closed = true; pending.length = 0 },
  }
}

type WheelInput = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'altKey'> & { wheelDeltaY?: number }
export interface Swipe { time: number; distance: number; fired: boolean; trackpad?: boolean }

export function wheelAction(input: WheelInput, navigates: boolean, density = 1, trackpad?: boolean) {
  const { deltaMode, deltaX, deltaY, wheelDeltaY, ctrlKey, altKey } = input
  if (ctrlKey) return 'pinch'
  if (!deltaY || deltaX) return 'scroll'
  const tick = wheelDeltaY ? wheelDeltaY % 120 === 0 || (wheelDeltaY * density) % 120 === 0 : Math.abs(deltaY) >= 50
  if (!deltaMode && (trackpad ?? (!tick && !altKey))) return 'scroll'
  return navigates !== altKey ? 'navigate' : 'zoom'
}

export function swipeStep(swipe: Swipe, horizontal: number, vertical: number, time: number) {
  if (!swipe.trackpad && time - swipe.time > 200) {
    swipe.distance = 0
    swipe.fired = false
  }
  swipe.time = time
  if (swipe.fired || Math.abs(horizontal) <= Math.abs(vertical) * 1.4) return 0
  swipe.distance += horizontal
  if (Math.abs(swipe.distance) < 44) return 0
  swipe.fired = true
  return Math.sign(swipe.distance)
}
