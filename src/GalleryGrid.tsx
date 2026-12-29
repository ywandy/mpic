import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { Check, Folder, Heart, ImageOff, Play, Star, X } from 'lucide-react'
import { edgeSpeed, hitIndices, rectangle, type Rect } from './marquee'
import { mediaURL, startDrag } from './bridge'
import { folderName } from './GallerySidebar'
import type { GalleryProps, MediaItem } from './types'

const gap = 14
const caption = 22
const rowGap = 20
const padding = 18
const thumbnailEdge = 420
const cacheLimit = 16 // At most 10.8 MiB of RGBA pixels outside the rendered tiles.
type ThumbnailCache = Map<string, HTMLImageElement>

interface Tile {
  index: number
  left: number
  top: number
  height: number
}

function layoutTiles(count: number, viewport: number, size: number, aspect?: (index: number) => number) {
  const available = Math.max(112, viewport - 40)
  const desired = Math.round((available + gap) / (size + gap))
  const columns = Math.max(1, Math.min(desired, Math.floor((available + gap) / (112 + gap))))
  const width = (available + gap) / columns - gap
  const lanes: Tile[][] = Array.from({ length: columns }, () => [])
  const bottoms = lanes.map(() => padding)
  const tiles: Tile[] = []
  for (let index = 0; index < count; index++) {
    const column = aspect ? bottoms.indexOf(Math.min(...bottoms)) : index % columns
    const ratio = aspect?.(index) ?? 1.5
    const height = width / (Number.isFinite(ratio) && ratio > 0 ? ratio : 1.5)
    const tile = { index, left: 20 + column * (width + gap), top: bottoms[column], height }
    lanes[column].push(tile)
    tiles.push(tile)
    bottoms[column] += height + caption + rowGap
  }
  return { width, height: Math.max(...bottoms), tiles, lanes }
}

function visibleTiles(lanes: Tile[][], start: number, end: number) {
  const visible: Tile[] = []
  for (const lane of lanes) {
    let low = 0
    let high = lane.length
    while (low < high) {
      const middle = (low + high) >>> 1
      const tile = lane[middle]
      if (tile.top + tile.height + caption < start) low = middle + 1
      else high = middle
    }
    for (let index = low; index < lane.length && lane[index].top < end; index++) {
      visible.push(lane[index])
    }
  }
  return visible.sort((first, second) => first.index - second.index)
}

function adjacent(tiles: Tile[], index: number, key: string) {
  const origin = tiles[index]
  if (!origin) return 0
  if (key === 'ArrowLeft') return Math.max(0, index - 1)
  if (key === 'ArrowRight') return Math.min(tiles.length - 1, index + 1)
  let nearest = index
  let distance = Infinity
  for (const tile of tiles) {
    const vertical = tile.top - origin.top + (tile.height - origin.height) / 2
    if (key === 'ArrowUp' ? vertical >= 0 : vertical <= 0) continue
    const squared = vertical ** 2 + (tile.left - origin.left) ** 2
    if (squared < distance) {
      distance = squared
      nearest = tile.index
    }
  }
  return nearest
}

export function durationLabel(duration: number) {
  const seconds = Math.round(duration)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function Thumbnail({ file, duration, selected, cache }: {
  file: MediaItem; duration?: number; selected: boolean; cache: ThumbnailCache
}) {
  const [failed, setFailed] = useState(false)
  const source = useMemo(() => mediaURL(file, thumbnailEdge), [file])
  const mount = useCallback((host: HTMLSpanElement | null) => {
    if (!host) return
    let image = cache.get(source)
    if (image) cache.delete(source)
    else {
      image = new Image()
      image.alt = ''
      image.draggable = false
      image.decoding = 'async'
      image.src = source
    }
    image.onerror = () => setFailed(true)
    host.append(image)
    return () => {
      image.onerror = null
      image.remove()
      if (!image.complete || !image.naturalWidth || !image.naturalHeight ||
          Math.max(image.naturalWidth, image.naturalHeight) > thumbnailEdge) return
      cache.set(source, image)
      if (cache.size > cacheLimit) cache.delete(cache.keys().next().value!)
    }
  }, [cache, source])

  return <>
    <div className="mg-image">
      {failed ? <ImageOff size={24} aria-label="无法载入缩略图" /> : <span className="mg-thumbnail" ref={mount} />}
      {file.kind === 'video' && <span className="mg-badge"><Play size={11} fill="currentColor" />
        {duration != null && durationLabel(duration)}</span>}
      {(file.raw || file.isRaw) && <span className="mg-badge">{file.raw ? 'RAW + JPG' : 'RAW'}</span>}
      {file.mark !== 'none' && <span className="mg-badge mg-mark">{file.mark === 'favorite'
        ? <Heart size={13} color="#ffa6ba" fill="currentColor" /> : <X size={14} />}</span>}
    </div>
    <div className="mg-caption">
      <span className="mg-name"><span>{file.name.slice(0, -9)}</span>{file.name.slice(-9)}</span>
      {file.stars > 0 && <span className="mg-stars"><Star size={12} fill="currentColor" />{file.stars}</span>}
    </div>
    <span className="mg-check" data-toggle="" title={selected ? '取消选择' : '加入选择'}>
      <span>{selected && <Check size={13} strokeWidth={3.4} />}</span>
    </span>
  </>
}

interface GridProps {
  gallery: GalleryProps
  search: RefObject<HTMLInputElement | null>
  context: (event: MouseEvent, file: MediaItem) => void
  folderMenu: (event: MouseEvent, path: string) => void
  children: ReactNode
}

export function GalleryGrid({ gallery, search, context, folderMenu, children }: GridProps) {
  const { items, index, selected, settings, details, select, directories } = gallery
  const [thumbnails] = useState<ThumbnailCache>(() => new Map())
  const [folder, setFolder] = useState<string>()
  const folderCount = directories.length
  const count = folderCount + items.length
  const folderIndex = folder && !selected.size ? directories.indexOf(folder) : -1
  const mediaCursor = selected.size || index ? folderCount + index : 0
  const cursor = folderIndex >= 0 ? folderIndex : mediaCursor
  useEffect(() => {
    if (folderIndex === -1) setFolder(undefined)
  }, [folderIndex])
  const suppressScroll = useRef(false)
  const [box, setBox] = useState<Rect>()
  const drag = useRef<{
    id: number; x: number; y: number; clientX: number; clientY: number; active: boolean
    frame: number; base: Set<string>; restore: () => void; folder?: string
  } | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const id = useId()
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [scroll, setScroll] = useState({ top: 0, delta: 0 })
  useLayoutEffect(() => {
    const element = viewport.current!
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const flow = settings.waterfall ? items : null
  const info = flow ? details : null
  const layout = useMemo(() => layoutTiles(count, size.width, settings.gridWidth, flow && info ? position => {
    if (position < folderCount) return 1.5
    const metadata = info[flow[position - folderCount].path]
    return metadata?.width && metadata.height ? metadata.width / metadata.height : 1.5
  } : undefined), [count, folderCount, flow, info, size.width, settings.gridWidth])
  const current = layout.tiles[cursor]
  useLayoutEffect(() => {
    const element = viewport.current!
    if (drag.current || suppressScroll.current) {
      suppressScroll.current = false
      return
    }
    if (!current || !size.height) return
    const start = current.top - padding
    const end = current.top + current.height + caption + padding - size.height
    if (start < element.scrollTop || end > element.scrollTop) {
      element.scrollTop = start < element.scrollTop ? start : Math.min(start, end)
      setScroll({ top: element.scrollTop, delta: 0 })
    }
  }, [cursor, current?.top, current?.height, size.height])

  function selectTile(position: number, extend = false, toggle = false, clicked = false) {
    suppressScroll.current = clicked
    viewport.current?.focus({ preventScroll: true })
    setFolder(directories[position])
    if (position < folderCount) gallery.clear()
    else select(position - folderCount, extend, toggle)
  }

  function clearSelection() {
    setFolder(undefined)
    gallery.clear()
  }

  function start(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current || !items.length || !(event.target as Element).matches('.mg-viewport,.mg-content')) return
    const element = event.currentTarget
    const bounds = element.getBoundingClientRect()
    if (event.clientX - bounds.left >= element.clientWidth) return
    element.focus({ preventScroll: true })
    if (event.isTrusted) element.setPointerCapture(event.pointerId)
    drag.current = {
      id: event.pointerId, x: event.clientX - bounds.left + element.scrollLeft, y: event.clientY - bounds.top + element.scrollTop,
      clientX: event.clientX, clientY: event.clientY, active: false, frame: 0, folder,
      base: event.metaKey || event.ctrlKey || event.shiftKey ? selected : new Set(), restore: gallery.rememberSelection(),
    }
  }

  function draw(finish = false) {
    const state = drag.current, element = viewport.current
    if (!state || !element || !state.active) return
    cancelAnimationFrame(state.frame)
    const bounds = element.getBoundingClientRect()
    const y = state.clientY - bounds.top
    const speed = finish ? 0 : edgeSpeed(y, element.clientHeight)
    const previous = element.scrollTop
    if (speed) element.scrollTop += speed
    const rect = rectangle(state.x, state.y,
      Math.min(element.clientWidth, Math.max(0, state.clientX - bounds.left)) + element.scrollLeft,
      Math.max(0, Math.min(element.scrollHeight, y + element.scrollTop)))
    if (!finish) setBox(rect)
    gallery.setMarqueeSelection(hitIndices(layout.tiles, layout.width, caption, folderCount, rect), state.base, finish)
    if (speed && previous !== element.scrollTop) state.frame = requestAnimationFrame(() => draw())
  }

  function move(event: React.PointerEvent<HTMLDivElement>) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    if (!state.active && Math.hypot(state.clientX - event.clientX, state.clientY - event.clientY) <= 4) return
    state.active = true
    state.clientX = event.clientX
    state.clientY = event.clientY
    setFolder(undefined)
    draw()
  }

  function end(cancel: boolean) {
    const state = drag.current
    if (!state) return
    cancelAnimationFrame(state.frame)
    if (state.active) {
      suppressScroll.current = true
      if (cancel) { state.restore(); setFolder(state.folder) }
      else draw(true)
      setBox(undefined)
    }
    drag.current = null
    if (viewport.current?.hasPointerCapture(state.id)) viewport.current.releasePointerCapture(state.id)
  }

  useLayoutEffect(() => {
    const cancel = () => end(true)
    window.addEventListener('blur', cancel)
    return () => { window.removeEventListener('blur', cancel); cancel() }
  }, [layout, items, size.height])

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (drag.current && event.key === 'Escape') {
      event.preventDefault()
      end(true)
      return
    }
    const root = viewport.current?.closest('.mpic-gallery')
    const target = event.target
    if (!root || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey ||
      !(target instanceof Element) || (target !== document.body && !root.contains(target)) ||
      target.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="menu"],dialog') ||
      document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="menu"]:not([hidden])') ||
      ('popover' in HTMLElement.prototype && document.querySelector(':popover-open')) || !root.getClientRects().length) return
    const key = event.key
    if (event.metaKey || event.ctrlKey) {
      if (event.shiftKey) return
      if (key.toLowerCase() === 'f') search.current?.select()
      else if (key.toLowerCase() === 'a') { setFolder(undefined); gallery.selectAll() }
      else return
    } else if (key === 'Escape') clearSelection()
    else if (count && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(key)) {
      const next = selected.size || folderIndex >= 0 ? adjacent(layout.tiles, cursor, key) : 0
      selectTile(next, event.shiftKey)
    } else if ((key === 'Enter' || key === ' ') && (selected.size || folderIndex >= 0) && !target.closest('button,a')) {
      if (!event.repeat) {
        if (folderIndex >= 0) gallery.browse(directories[folderIndex])
        else gallery.open()
      }
    } else return
    event.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  // Keep both sides warm for sudden reversals, then shrink the window after the fling.
  const base = Math.max(240, size.height * 1.5)
  const buffer = Math.max(base, Math.min(size.height * 4, Math.abs(scroll.delta) * 7))
  useEffect(() => {
    if (buffer === base) return
    const timer = window.setTimeout(() => setScroll(current => ({ top: current.top, delta: 0 })), 250)
    return () => clearTimeout(timer)
  }, [scroll, buffer, base])

  const visible = size.width ? visibleTiles(layout.lanes, scroll.top - buffer, scroll.top + size.height + buffer) : []
  return <div ref={viewport} className="mg-viewport" tabIndex={0} role="listbox" aria-label="图库"
    aria-multiselectable="true" aria-activedescendant={visible.some(tile => tile.index === cursor) ? `${id}-${cursor}` : undefined}
    onPointerDown={start} onPointerMove={move}
    onPointerUp={event => { if (drag.current?.id === event.pointerId) { move(event); end(false) } }}
    onPointerCancel={() => end(true)} onLostPointerCapture={() => end(true)}
    onScroll={event => {
      const top = event.currentTarget.scrollTop
      setScroll(previous => ({ top, delta: top - previous.top }))
    }}>
    {count === 0 ? children : <div className="mg-content" style={{ height: layout.height }}>
      {box && <div aria-hidden="true" className="mg-marquee" style={box} />}
      {visible.map(tile => {
        const attributes = {
          id: `${id}-${tile.index}`, role: 'option', 'aria-current': tile.index === cursor,
          'aria-posinset': tile.index + 1, 'aria-setsize': count,
          style: { left: tile.left, top: tile.top, width: layout.width, height: tile.height + caption },
        }
        const directory = directories[tile.index]
        if (directory) {
          const name = folderName(directory)
          return <div {...attributes} key={directory} className="mg-tile mg-folder" title={name}
            aria-label={`文件夹 ${name}`} aria-selected={folderIndex === tile.index}
            onClick={event => { if (event.detail < 2) selectTile(tile.index) }}
            onDoubleClick={() => gallery.browse(directory)}
            onContextMenu={event => { selectTile(tile.index); folderMenu(event, directory) }}>
            <div className="mg-image"><Folder aria-hidden="true" /></div>
            <div className="mg-caption"><span className="mg-ellipsis">{name}</span></div>
          </div>
        }
        const fileIndex = tile.index - folderCount
        const file = items[fileIndex]
        const active = selected.has(file.path)
        const label = [file.name, file.raw && `配对 RAW ${file.raw.name}`, file.stars && `${file.stars} 星`,
          file.mark === 'favorite' && '收藏', file.mark === 'rejected' && '淘汰'].filter(Boolean).join('，')
        return <div {...attributes} key={`${file.path}:${file.version}`} className="mg-tile"
          aria-label={label} aria-selected={active} title={file.name} draggable
          onClick={event => {
            const toggle = !!(event.target as Element).closest('[data-toggle]')
            if (toggle) selectTile(tile.index, event.shiftKey, true, true)
            else if (event.detail < 2) gallery.open(fileIndex)
          }}
          onContextMenu={event => {
            event.preventDefault()
            if (!active) selectTile(tile.index)
            context(event, file)
          }}
          onDragStart={event => {
            event.preventDefault()
            startDrag(active ? items.filter(item => selected.has(item.path)) : [file])
          }}>
          <Thumbnail file={file} selected={active} duration={details[file.path]?.duration} cache={thumbnails} />
        </div>
      })}
    </div>}
  </div>
}
