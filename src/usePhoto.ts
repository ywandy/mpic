import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { fitScale, fitView, frameFor, panBy, swipeStep, wheelAction, zoomAt } from './viewerGeometry'
import type { Point, Size, Swipe, Viewport } from './viewerGeometry'

function localPoint(element: HTMLElement, event: { clientX: number; clientY: number }) {
  const rect = element.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function useViewport(stage: RefObject<HTMLDivElement | null>) {
  const [area, setArea] = useState<Viewport>({ width: 1, height: 1, density: window.devicePixelRatio })
  useLayoutEffect(() => {
    const element = stage.current!
    function measure() {
      setArea({ width: element.clientWidth || 1, height: element.clientHeight || 1, density: window.devicePixelRatio })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    const resolution = matchMedia(`(resolution: ${area.density}dppx)`)
    resolution.addEventListener('change', measure)
    return () => {
      observer.disconnect()
      resolution.removeEventListener('change', measure)
    }
  }, [area.density, stage])
  return area
}

export function usePhoto(canZoom: boolean, wheelNavigates: boolean, move: (delta: number) => void, swipe: RefObject<Swipe>) {
  const stage = useRef<HTMLDivElement>(null)
  const area = useViewport(stage)
  const [preview, setPreview] = useState<Size>()
  const [original, setOriginal] = useState<Size>()
  const [detailFailed, setDetailFailed] = useState(false)
  const [view, setView] = useState(fitView)
  const [pending, setPending] = useState<Point | null>()
  const [holding, setHolding] = useState(false)
  const [keyHeld, setKeyHeld] = useState(false)
  const [pointer, setPointer] = useState<Point>()
  const hover = useRef<Point | undefined>(undefined)
  const drag = useRef<Point | null>(null)
  const holdTimer = useRef<number | undefined>(undefined)
  const pinching = useRef(false)
  const checking = !detailFailed && (holding || keyHeld) && view.zoom !== 'actual'
  const wantsDetail = !detailFailed && (pending !== undefined || checking || view.zoom !== 1)
  const pixels = original ?? preview ?? area
  const actualZoom = 1 / (fitScale(area, pixels) * area.density)
  const zoom = view.zoom === 'actual' ? actualZoom : view.zoom
  const displayed = checking && original ? zoomAt(area, pixels, view, 'actual', pointer) : view
  const frame = frameFor(area, pixels, displayed)

  function fit() {
    setPending(undefined)
    setView(fitView)
  }

  function actual(point?: Point) {
    if (!preview || detailFailed) return
    if (original) setView(previous => zoomAt(area, original, previous, 'actual', point))
    else setPending(point ?? null)
  }

  function loadedOriginal(size: Size) {
    setOriginal(size)
    if (pending !== undefined) {
      setView(previous => zoomAt(area, size, previous, 'actual', pending ?? undefined))
      setPending(undefined)
    }
  }

  function failedOriginal() {
    setDetailFailed(true)
    fit()
  }

  function scale(factor: number, point?: Point) {
    if (!canZoom || !preview || checking || !Number.isFinite(factor) || factor <= 0) return
    setPending(undefined)
    setView(previous => {
      const current = previous.zoom === 'actual' ? actualZoom : previous.zoom
      const next = Math.min(Math.max(16, current), Math.max(Math.min(1, current), current * factor))
      return zoomAt(area, pixels, previous, next, point)
    })
  }

  function pan(deltaX: number, deltaY: number) {
    setView(previous => panBy(area, pixels, previous, deltaX, deltaY))
  }

  function release() {
    clearTimeout(holdTimer.current)
    holdTimer.current = undefined
    drag.current = null
    setHolding(false)
  }

  function peek(pressed: boolean) {
    if (pressed) setPointer(hover.current)
    setKeyHeld(pressed)
  }

  const pointerEvents = {
    onDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
      if (view.zoom === 'actual' || pending !== undefined) fit()
      else actual(localPoint(event.currentTarget, event))
    },
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!preview || event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      const point = localPoint(event.currentTarget, event)
      drag.current = hover.current = point
      if (view.zoom !== 'actual' && !detailFailed) {
        holdTimer.current = window.setTimeout(() => {
          setPointer(point)
          setHolding(true)
        }, 250)
      }
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const point = localPoint(event.currentTarget, event)
      hover.current = point
      if (checking) setPointer(point)
      if (!drag.current) return
      const deltaX = point.x - drag.current.x
      const deltaY = point.y - drag.current.y
      if (Math.hypot(deltaX, deltaY) < 4 && holdTimer.current !== undefined) return
      clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      drag.current = point
      if (!checking && view.zoom !== 1) pan(deltaX, deltaY)
    },
    onPointerLeave() { hover.current = undefined },
    onLostPointerCapture: release,
    onPointerUp: release,
    onPointerCancel: release,
  }

  function blocked() {
    return checking || drag.current || document.querySelector('dialog[open], .vw-menu')
  }

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (blocked()) return
    const { deltaX, deltaY, timeStamp } = event
    const element = stage.current!
    if (event.target instanceof HTMLVideoElement && event.clientY > element.getBoundingClientRect().bottom - 64) return
    event.preventDefault()
    if (pinching.current) return
    const action = wheelAction(event, wheelNavigates, area.density, swipe.current.trackpad)
    if (action === 'pinch') scale(Math.exp(-deltaY * 0.01), localPoint(element, event))
    else if (action === 'navigate') move(Math.sign(deltaY))
    else if (action === 'zoom') scale(1.15 ** -Math.sign(deltaY), localPoint(element, event))
    else if (view.zoom !== 1 && canZoom) pan(-deltaX, -deltaY)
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
      setKeyHeld(false)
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
    stage, preview, setPreview, original, loadedOriginal, failedOriginal, detailFailed,
    frame, zoom, fit, scale, actual, peek, pointerEvents, wantsDetail,
    native: displayed.zoom === 'actual', fitted: view.zoom === 1,
    canEnlarge: zoom < 16, canReduce: zoom > 1,
  }
}
