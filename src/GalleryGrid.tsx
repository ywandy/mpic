import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { Check, Heart, ImageOff, Play, Star, X } from 'lucide-react'
import { mediaURL, startDrag } from './bridge'
import type { GalleryProps, MediaItem } from './types'

const gap = 14
const caption = 22
const rowGap = 20
const padding = 18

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

function visibleTiles(lanes: Tile[][], scroll: number, height: number) {
  const visible: Tile[] = []
  const buffer = Math.max(240, height / 2)
  for (const lane of lanes) {
    let low = 0
    let high = lane.length
    while (low < high) {
      const middle = (low + high) >>> 1
      const tile = lane[middle]
      if (tile.top + tile.height + caption < scroll - buffer) low = middle + 1
      else high = middle
    }
    for (let index = low; index < lane.length && lane[index].top < scroll + height + buffer; index++) {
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

function durationLabel(duration: number) {
  const seconds = Math.round(duration)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function Thumbnail({ file, duration, selected }: { file: MediaItem; duration?: number; selected: boolean }) {
  const [failed, setFailed] = useState(false)
  const source = useMemo(() => mediaURL(file, 420), [file])
  return <>
    <div className="mg-image">
      {failed ? <ImageOff size={24} aria-label="无法载入缩略图" /> :
        <img src={source} alt="" draggable={false} decoding="async" onError={() => setFailed(true)} />}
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
  children: ReactNode
}

export function GalleryGrid({ gallery, search, context, children }: GridProps) {
  const { items, index, selected, settings, details, select } = gallery
  const viewport = useRef<HTMLDivElement>(null)
  const id = useId()
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [scroll, setScroll] = useState(0)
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
  const layout = useMemo(() => layoutTiles(items.length, size.width, settings.gridWidth, flow && info ? position => {
    const metadata = info[flow[position].path]
    return metadata?.width && metadata.height ? metadata.width / metadata.height : 1.5
  } : undefined), [items.length, flow, info, size.width, settings.gridWidth])
  const current = layout.tiles[index]
  useLayoutEffect(() => {
    const element = viewport.current!
    if (!current || !size.height) return
    const start = current.top - padding
    const end = current.top + current.height + caption + padding - size.height
    if (start < element.scrollTop || end > element.scrollTop) {
      element.scrollTop = start < element.scrollTop ? start : Math.min(start, end)
      setScroll(element.scrollTop)
    }
  }, [index, items[index]?.path, current?.top, current?.height, size.height])

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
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
      else if (key.toLowerCase() === 'a') gallery.selectAll()
      else return
    } else if (key === 'Escape') gallery.clear()
    else if (items.length && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(key)) {
      const next = selected.size ? adjacent(layout.tiles, index, key) : 0
      viewport.current?.focus({ preventScroll: true })
      select(next, event.shiftKey, false)
    } else if ((key === 'Enter' || key === ' ') && selected.size && !target.closest('button,a')) {
      if (!event.repeat) gallery.open()
    } else return
    event.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  const visible = size.width ? visibleTiles(layout.lanes, scroll, size.height) : []
  return <div ref={viewport} className="mg-viewport" tabIndex={0} role="listbox" aria-label="图库"
    aria-multiselectable="true" aria-activedescendant={visible.some(tile => tile.index === index) ? `${id}-${index}` : undefined}
    onScroll={event => setScroll(event.currentTarget.scrollTop)}
    onClick={event => {
      if (event.target === event.currentTarget || (event.target as Element).classList.contains('mg-content')) {
        viewport.current?.focus({ preventScroll: true })
        gallery.clear()
      }
    }}>
    {items.length === 0 ? children : <div className="mg-content" style={{ height: layout.height }}>
      {visible.map(tile => {
        const file = items[tile.index]
        const active = selected.has(file.path)
        const label = [file.name, file.raw && `配对 RAW ${file.raw.name}`, file.stars && `${file.stars} 星`,
          file.mark === 'favorite' && '收藏', file.mark === 'rejected' && '淘汰'].filter(Boolean).join('，')
        return <div key={`${file.path}:${file.version}`} id={`${id}-${tile.index}`} role="option"
          className="mg-tile" aria-current={tile.index === index} aria-label={label} aria-selected={active} aria-posinset={tile.index + 1}
          aria-setsize={items.length} title={file.name} style={{ left: tile.left, top: tile.top, width: layout.width,
            height: tile.height + caption }} draggable
          onClick={event => {
            viewport.current?.focus({ preventScroll: true })
            const toggle = !!(event.target as Element).closest('[data-toggle]')
            if (event.detail < 2) select(tile.index, event.shiftKey, toggle || event.metaKey || event.ctrlKey)
          }}
          onDoubleClick={event => {
            if (!(event.target as Element).closest('[data-toggle]')) gallery.open(tile.index)
          }}
          onContextMenu={event => {
            event.preventDefault()
            if (!active) select(tile.index, false, false)
            context(event, file)
          }}
          onDragStart={event => {
            event.preventDefault()
            startDrag(active ? items.filter(item => selected.has(item.path)) : [file])
          }}>
          <Thumbnail file={file} selected={active} duration={details[file.path]?.duration} />
        </div>
      })}
    </div>}
  </div>
}
