import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { inputQueue, swipeStep, wheelAction } from './viewerGeometry'
import type { Area, Point, Size, Snapshot, Swipe } from './viewerGeometry'
import type { FileEntry } from './types'

let generation = 0

function area(element: HTMLElement): Area {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x, y, width, height, windowWidth: innerWidth, windowHeight: innerHeight,
    density: devicePixelRatio, light: document.documentElement.dataset.theme === 'light' }
}

function localPoint(element: HTMLElement, event: { clientX: number; clientY: number }) {
  const rect = element.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

export function usePhoto(file: FileEntry, canZoom: boolean, wheelNavigates: boolean, move: (delta: number) => void, swipe: RefObject<Swipe>) {
  const stage = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<Size>()
  const [view, setView] = useState<Snapshot>({
    zoom: 1, fitted: true, actual: false, loading: false, failed: false, native: false, fallback: false,
  })
  const inputs = useRef<ReturnType<typeof inputQueue> | null>(null)
  const [original, setOriginal] = useState(false)
  const [detailFailed, setDetailFailed] = useState(false)
  const hover = useRef<Point | undefined>(undefined)
  const drag = useRef<Point | null>(null)
  const holdTimer = useRef<number | undefined>(undefined)
  const holding = useRef(false)
  const keyHeld = useRef(false)
  const pinching = useRef(false)
  const checking = () => holding.current || keyHeld.current

  useLayoutEffect(() => {
    if (!canZoom || !preview) return
    const element = stage.current!
    const token = ++generation
    let active = true
    const changes = new Channel<Snapshot>(snapshot => {
      if (!active) return
      if (!snapshot.fallback) setOriginal(false)
      setView(snapshot)
    })
    const opened = invoke<void>('photo_open', {
      token, file, area: area(element), preview: [preview.width, preview.height], changes,
    })
    const queue = inputQueue(opened, inputs => invoke('photo_input', { token, inputs }), () => {
      if (active) setDetailFailed(true)
    })
    inputs.current = queue
    function resize() { queue.push({ type: 'resize', area: area(element) }) }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    const theme = new MutationObserver(resize)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    let resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
    function densityChanged() {
      resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
      resolution.addEventListener('change', densityChanged, { once: true })
      resize()
    }
    resolution.addEventListener('change', densityChanged, { once: true })
    window.addEventListener('resize', resize)
    return () => {
      active = false
      inputs.current = null
      queue.close()
      observer.disconnect()
      theme.disconnect()
      resolution.removeEventListener('change', densityChanged)
      window.removeEventListener('resize', resize)
      void invoke('photo_close', { token }).catch(() => {})
    }
  }, [canZoom, preview, file.key, file.version, file.path])

  function fit() { inputs.current?.push({ type: 'fit' }) }
  function actual(point?: Point) {
    if (!detailFailed && !view.failed) inputs.current?.push({ type: 'actual', point })
  }
  function failedOriginal() { setDetailFailed(true); fit() }
  function scale(factor: number, point?: Point) {
    if (canZoom && !checking() && Number.isFinite(factor)) inputs.current?.push({ type: 'scale', factor, point })
  }
  function pan(x: number, y: number) { inputs.current?.push({ type: 'pan', x, y }) }
  function updatePeek() {
    inputs.current?.push({ type: 'peek', on: checking(), point: hover.current })
  }
  function release() {
    clearTimeout(holdTimer.current)
    holdTimer.current = undefined
    drag.current = null
    if (holding.current) { holding.current = false; updatePeek() }
  }
  function peek(pressed: boolean) {
    if (pressed && (view.failed || detailFailed || view.actual)) return
    keyHeld.current = pressed
    updatePeek()
  }

  const pointerEvents = {
    onDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
      if (view.actual || (view.loading && view.fitted)) fit()
      else actual(localPoint(event.currentTarget, event))
    },
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!preview || event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      const point = localPoint(event.currentTarget, event)
      drag.current = hover.current = point
      if (!view.actual && !detailFailed && !view.failed) {
        holdTimer.current = window.setTimeout(() => {
          holding.current = true
          updatePeek()
        }, 250)
      }
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const point = localPoint(event.currentTarget, event)
      hover.current = point
      if (checking()) updatePeek()
      if (!drag.current) return
      const deltaX = point.x - drag.current.x
      const deltaY = point.y - drag.current.y
      if (Math.hypot(deltaX, deltaY) < 4 && holdTimer.current !== undefined) return
      clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      drag.current = point
      if (!checking() && !view.fitted) pan(deltaX, deltaY)
    },
    onPointerLeave() { hover.current = undefined },
    onLostPointerCapture: release,
    onPointerUp: release,
    onPointerCancel: release,
  }

  function blocked() {
    return checking() || drag.current || document.querySelector('dialog[open], .vw-menu')
  }

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (blocked()) return
    const { deltaX, deltaY, timeStamp } = event
    const element = stage.current!
    if (event.target instanceof HTMLVideoElement && event.clientY > element.getBoundingClientRect().bottom - 64) return
    event.preventDefault()
    if (pinching.current) return
    const action = wheelAction(event, wheelNavigates, window.devicePixelRatio, swipe.current.trackpad)
    if (action === 'pinch') scale(Math.exp(-deltaY * 0.01), localPoint(element, event))
    else if (action === 'navigate') move(Math.sign(deltaY))
    else if (action === 'zoom') scale(1.15 ** -Math.sign(deltaY), localPoint(element, event))
    else if (!view.fitted && canZoom) pan(-deltaX, -deltaY)
    else {
      const step = swipeStep(swipe.current, deltaX, deltaY, timeStamp)
      if (step) move(step)
    }
  })

  const threeFinger = useEffectEvent((event: Event) => {
    if (blocked() || pinching.current) return
    const input = (event as CustomEvent<{ direction: string; clientX: number; clientY: number }>).detail
    swipe.current = { time: event.timeStamp, distance: 0, fired: true, trackpad: true }
    if (input.direction === 'left') move(1)
    else if (input.direction === 'right') move(-1)
    else if (input.direction === 'up' || input.direction === 'down') {
      scale(input.direction === 'up' ? 1.25 : 0.8, localPoint(stage.current!, input))
    }
  })

  const pinch = useEffectEvent((factor: number, point: Point) => {
    if (!blocked()) scale(factor, point)
  })
  useEffect(() => {
    const element = stage.current!
    let previousScale = 1
    function beginScroll(event: Event) {
      swipe.current = { time: event.timeStamp, distance: 0, fired: false, trackpad: (event as CustomEvent<boolean>).detail }
    }
    function gesture(event: Event) {
      event.preventDefault()
      const input = event as MouseEvent & { scale: number }
      if (event.type === 'gesturestart') {
        pinching.current = true
        previousScale = 1
      } else if (event.type === 'gestureend') pinching.current = false
      else if (pinching.current && input.scale > 0) {
        pinch(input.scale / previousScale, localPoint(element, input))
        previousScale = input.scale
      }
    }
    function reset() {
      pinching.current = false
      release()
      if (keyHeld.current) { keyHeld.current = false; updatePeek() }
    }
    window.addEventListener('blur', reset)
    window.addEventListener('mpic-scroll-start', beginScroll)
    element.addEventListener('wheel', wheel, { passive: false })
    element.addEventListener('mpic-swipe', threeFinger)
    element.addEventListener('gesturestart', gesture)
    element.addEventListener('gesturechange', gesture)
    element.addEventListener('gestureend', gesture)
    return () => {
      clearTimeout(holdTimer.current)
      window.removeEventListener('blur', reset)
      window.removeEventListener('mpic-scroll-start', beginScroll)
      element.removeEventListener('wheel', wheel)
      element.removeEventListener('mpic-swipe', threeFinger)
      element.removeEventListener('gesturestart', gesture)
      element.removeEventListener('gesturechange', gesture)
      element.removeEventListener('gestureend', gesture)
    }
  }, [swipe])

  return {
    stage, preview, setPreview, original, loadedOriginal: () => setOriginal(true), failedOriginal,
    frame: view.frame, zoom: view.zoom, fit, scale, actual, peek, pointerEvents,
    wantsDetail: view.loading || (view.fallback && !original && !detailFailed),
    native: view.actual, gpu: view.native, fallback: view.fallback && !detailFailed, fitted: view.fitted,
    detailFailed: view.failed || detailFailed, canEnlarge: view.zoom < 16, canReduce: view.zoom > 1,
  }
}
