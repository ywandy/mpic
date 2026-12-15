export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Viewport extends Size { density: number }
export interface View extends Point { zoom: number | 'actual' }

export const fitView: View = { zoom: 1, x: 0, y: 0 }

export function fitScale(area: Viewport, pixels: Size) {
  return Math.min(area.width / pixels.width, area.height / pixels.height)
}

function bounded(offset: number, overflow: number) {
  if (overflow <= 0) return 0
  return Math.max(-overflow / 2, Math.min(overflow / 2, offset))
}

export function frameFor(area: Viewport, pixels: Size, view: View) {
  const scale = view.zoom === 'actual' ? 1 / area.density : fitScale(area, pixels) * view.zoom
  const width = pixels.width * scale
  const height = pixels.height * scale
  function origin(overflow: number, offset: number) {
    const position = bounded(offset, overflow) - overflow / 2
    return view.zoom === 'actual' ? Math.round(position * area.density) / area.density : position
  }
  return { width, height, left: origin(width - area.width, view.x), top: origin(height - area.height, view.y) }
}

export function panBy(area: Viewport, pixels: Size, view: View, deltaX: number, deltaY: number): View {
  const frame = frameFor(area, pixels, view)
  const overflowX = frame.width - area.width
  const overflowY = frame.height - area.height
  return {
    zoom: view.zoom,
    x: bounded(bounded(view.x, overflowX) + deltaX, overflowX),
    y: bounded(bounded(view.y, overflowY) + deltaY, overflowY),
  }
}

export function zoomAt(area: Viewport, pixels: Size, view: View, zoom: View['zoom'], point?: Point): View {
  if (zoom === 1) return fitView
  const before = frameFor(area, pixels, view)
  const next = frameFor(area, pixels, { ...fitView, zoom })
  const ratio = next.width / before.width
  const anchorX = point?.x ?? area.width / 2
  const anchorY = point?.y ?? area.height / 2
  return {
    zoom,
    x: bounded(anchorX - (anchorX - before.left) * ratio + (next.width - area.width) / 2, next.width - area.width),
    y: bounded(anchorY - (anchorY - before.top) * ratio + (next.height - area.height) / 2, next.height - area.height),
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
