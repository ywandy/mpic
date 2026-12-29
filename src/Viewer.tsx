import { bin } from './TrashDialog'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import {
  Check, ChevronDown, ChevronLeft, ChevronRight, CircleEllipsis, CircleX, Copy, FolderOpen, Heart,
  Info, LayoutGrid, Maximize, Pause, PictureInPicture2, Play, Scan, Settings, Share, Star, TriangleAlert, Volume2, VolumeX,
  X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { getInfo, mediaURL, notifyError, reveal, startDrag } from './bridge'
import { durationLabel } from './GalleryGrid'
import type { FileEntry, MediaInfo, MediaItem, ViewerProps } from './types'
import { usePhoto } from './usePhoto'
import type { Swipe } from './viewerGeometry'
import './viewer.css'

function identity(file: FileEntry) {
  return `${file.path}:${file.key}:${file.version}`
}

function pixels(image: HTMLImageElement) {
  return { width: image.naturalWidth, height: image.naturalHeight }
}

function Stars({ item, rate }: { item: MediaItem; rate: ViewerProps['rate'] }) {
  return <div className="vw-stars" role="group" aria-label="评分">
    {[1, 2, 3, 4, 5].map(score => <button key={score} title={`${score} 星`} aria-pressed={item.stars === score}
      onClick={() => rate(item.stars === score ? 0 : score)}>
      <Star size={15} fill={score <= item.stars ? 'currentColor' : 'none'} />
    </button>)}
  </div>
}

function Inspector({ file, props, close }: { file: FileEntry; props: ViewerProps; close: () => void }) {
  const [info, setInfo] = useState<MediaInfo | null>()
  const item = props.items[props.index]
  useEffect(() => {
    let active = true
    getInfo(file).then((result: MediaInfo) => { if (active) setInfo(result) }, () => { if (active) setInfo(null) })
    return () => { active = false }
  }, [file.path, file.version, file.key])

  const exif = [
    ['相机', info?.camera], ['镜头', info?.lens], ['时间', info?.taken], ['光圈', info?.aperture],
    ['快门', info?.shutter], ['ISO', info?.iso], ['焦距', info?.focalLength],
  ].filter(([, value]) => value)
  const seconds = Math.round(info?.duration ?? 0)
  const bytes = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
  return <>
    <div className="vw-line"><strong>文件信息</strong><button title="关闭信息栏" onClick={close}><X size={15} /></button></div>
    <div className="vw-name">{props.clipboard ? '剪贴板' : file.name}</div>
    {item.raw && <div className="vw-pair" role="group" aria-label="查看原件">
      {['JPG', 'RAW'].map(member => <button key={member} aria-pressed={member === (file.isRaw ? 'RAW' : 'JPG')}
        onClick={() => { if ((member === 'RAW') !== file.isRaw) props.toggleRaw() }}>{member}</button>)}
    </div>}
    {!props.clipboard && <div className="vw-line">
      <Stars item={item} rate={props.rate} />
      {item.mark === 'favorite' ? '已收藏' : item.mark === 'rejected' ? '已淘汰' : ''}
    </div>}
    <dl>
      <dt>格式</dt><dd>{file.name.split('.').pop()?.toUpperCase()}</dd>
      {info?.width && info.height ? <><dt>尺寸</dt><dd>{info.width} × {info.height}</dd></> : null}
      <dt>大小</dt><dd>{file.bytes >= 1048576 ? `${bytes.format(file.bytes / 1048576)} MB` : `${bytes.format(file.bytes / 1024)} KB`}</dd>
      {seconds > 0 && <><dt>时长</dt><dd>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</dd></>}
    </dl>
    {file.kind === 'image' && <><hr /><strong>拍摄信息</strong></>}
    {info === undefined ? <span>正在读取…</span> : info === null ? <span>无法读取媒体信息</span> :
      file.kind === 'image' && (exif.length ? <dl>{exif.map(([name, value]) =>
        <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl> : <span>没有可显示的 EXIF 信息</span>)}
    <hr />
    {props.clipboard ? <button className="vw-action" onClick={props.exportFiles}>另存副本…</button> :
      <button className="vw-action" onClick={() => reveal(file)}><FolderOpen size={14} />在 Finder 中显示</button>}
  </>
}

function Filmstrip({ items, index, go, clipboard, selected, settings }: ViewerProps) {
  const track = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ start: 0, end: 0 })
  const vertical = settings.filmstripPosition !== 'bottom'
  const pitch = vertical ? 62 : 80
  const scroll = vertical ? 'scrollTop' : 'scrollLeft'
  const extent = vertical ? 'clientHeight' : 'clientWidth'
  function measure() {
    const element = track.current!
    setRange({ start: Math.max(0, Math.floor(element[scroll] / pitch) - 3),
      end: Math.ceil((element[scroll] + element[extent]) / pitch) + 3 })
  }
  useLayoutEffect(() => {
    const element = track.current!
    function center() {
      element[scroll] = (index + 0.5) * pitch - element[extent] / 2
      measure()
    }
    center()
    const observer = new ResizeObserver(center)
    observer.observe(element)
    return () => observer.disconnect()
  }, [index, items.length, settings.filmstripPosition])

  return <nav className="vw-strip" aria-label="底片带">
    <div ref={track} className="vw-track" onScroll={measure} onWheel={event => {
      if (!vertical && Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY
    }}>
      <div style={{ [vertical ? 'height' : 'width']: items.length * pitch }}>
        {items.slice(range.start, range.end).map((item, offset) => {
          const position = range.start + offset
          const checked = selected.has(item.path)
          const label = [clipboard ? '剪贴板' : item.name, checked && '已选', item.raw && 'RAW + JPG', item.kind === 'video' && '视频',
            item.mark === 'favorite' && '已收藏', item.mark === 'rejected' && '已淘汰', item.stars > 0 && `${item.stars} 星`]
            .filter(Boolean).join('，')
          return <button key={identity(item)} className="vw-thumb" style={{ [vertical ? 'top' : 'left']: position * pitch + 5 }} aria-label={label}
            title={label} aria-current={position === index} tabIndex={position === index ? 0 : -1}
            onClick={() => go(position)} draggable={!clipboard} onDragStart={event => {
              event.preventDefault()
              if (!clipboard) startDrag([item])
            }}>
            <img alt="" src={mediaURL(item, 420)} draggable={false} onError={event => { event.currentTarget.hidden = true }} />
            {item.raw && <small>RAW + JPG</small>}
            {(item.mark !== 'none' || item.stars > 0 || item.kind === 'video') && <span>
              {item.kind === 'video' && <Play size={10} fill="currentColor" />}
              {item.mark === 'favorite' && <Heart size={11} fill="currentColor" />}
              {item.mark === 'rejected' && <X size={12} />}
              {item.stars > 0 && <><Star size={10} fill="var(--gold)" color="var(--gold)" />{item.stars}</>}
            </span>}
            {checked && <Check size={12} />}
          </button>
        })}
      </div>
    </div>
  </nav>
}

function MenuActions({ props, file, rating }: { props: ViewerProps; file: FileEntry; rating: boolean }) {
  const item = props.items[props.index]
  const { settings, updateSettings, clipboard } = props
  if (rating) return <>
    <Stars item={item} rate={props.rate} />
    <button onClick={() => props.rate(0)} disabled={!item.stars}>清除评分<kbd>0</kbd></button>
    <hr />
    <button onClick={() => props.mark('favorite')}><Heart size={14} />收藏<kbd>P</kbd></button>
    <button onClick={() => props.mark('rejected')}><CircleX size={14} />淘汰<kbd>X</kbd></button>
    <button onClick={() => props.mark('none')} disabled={item.mark === 'none'}>清除标记<kbd>U</kbd></button>
    <button onClick={props.undo} disabled={!props.canUndo}>撤销上次标记<kbd>⌘Z</kbd></button>
    <hr />
    <button aria-pressed={settings.autoAdvance} onClick={() => updateSettings({ autoAdvance: !settings.autoAdvance })}>
      标记后自动下一张{settings.autoAdvance && <Check size={14} />}
    </button>
  </>
  return <>
    {item.raw && <button onClick={props.toggleRaw}>查看 {file.isRaw ? 'JPG' : 'RAW'}</button>}
    {props.canUnpair && <button onClick={props.togglePair}>{item.raw ? '分开显示原件' : '重新配对'}</button>}
    {(item.raw || props.canUnpair) && <hr />}
    <button onClick={() => props.copy()}><Copy size={14} />复制<kbd>⌘C</kbd></button>
    {!clipboard && <>
      <button onClick={() => props.copy('paths')}>复制文件路径<kbd>⇧⌘C</kbd></button>
      {item.raw && <button onClick={() => props.copy('originals')}>复制全部原件</button>}
      <button onClick={() => reveal(file)}>在 Finder 中显示</button>
    </>}
    {!clipboard && <button onClick={props.trash}>移到{bin}…</button>}
    <button onClick={props.exportFiles}><Share size={14} />{clipboard ? '另存副本…' : '导出副本…'}<kbd>⌘E</kbd></button>
  </>
}

function usePrefetch({ items, index }: ViewerProps, enabled: boolean) {
  function neighbor(position: number) {
    const item = items[position]
    return item && mediaURL(item, item.kind === 'image' ? 2048 : 420)
  }
  const next = neighbor(index + 1)
  const previous = neighbor(index - 1)
  useEffect(() => {
    if (!enabled) return
    const images: HTMLImageElement[] = []
    const timer = window.setTimeout(() => {
      for (const url of [next, previous]) {
        if (!url) continue
        const image = new Image()
        image.decoding = 'async'
        image.fetchPriority = 'low'
        image.src = url
        images.push(image)
      }
    }, 130)
    return () => {
      clearTimeout(timer)
      for (const image of images) image.removeAttribute('src')
    }
  }, [enabled, next, previous])
}

// WebKit dims the whole picture behind its own controls, so playback lives in the dock instead.
function Player({ video, toggle }: { video: RefObject<HTMLVideoElement | null>; toggle: () => void }) {
  const [state, setState] = useState({ time: 0, duration: 0, paused: true, volume: 1 })
  const resume = useRef(false)
  useEffect(() => {
    const player = video.current!
    let frame = 0
    function sync() {
      cancelAnimationFrame(frame)
      setState({ time: player.currentTime, duration: player.duration || 0, paused: player.paused && !resume.current,
        volume: player.muted ? 0 : player.volume })
      if (!player.paused) frame = requestAnimationFrame(sync)
    }
    function fullscreen() { player.controls = document.fullscreenElement === player }
    const events = ['durationchange', 'play', 'pause', 'seeked', 'timeupdate', 'volumechange']
    events.forEach(name => player.addEventListener(name, sync))
    document.addEventListener('fullscreenchange', fullscreen)
    sync()
    return () => {
      cancelAnimationFrame(frame)
      events.forEach(name => player.removeEventListener(name, sync))
      document.removeEventListener('fullscreenchange', fullscreen)
    }
  }, [video])

  function scrub(event: React.PointerEvent<HTMLInputElement>) {
    const player = video.current!
    const slider = event.currentTarget
    resume.current = !player.paused
    player.pause()
    function release() {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      slider.blur()
      if (resume.current && player.isConnected) void player.play().catch(notifyError)
      resume.current = false
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }

  function setVolume(volume: number) {
    const player = video.current!
    player.volume = volume
    player.muted = volume === 0
  }

  const { time, duration, paused, volume } = state
  return <>
    <button title={paused ? '播放  空格' : '暂停  空格'} disabled={!duration} onClick={toggle}>
      {paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}</button>
    <input className="vw-seek" type="range" min={0} max={duration} step="any" value={time} disabled={!duration}
      aria-label="播放进度" aria-valuetext={durationLabel(time)} onPointerDown={scrub} onChange={event => {
        const target = event.target.valueAsNumber
        video.current!.currentTime = target
        setState(previous => ({ ...previous, time: target }))
      }} />
    <span className="vw-time">{durationLabel(time)} / {durationLabel(duration)}</span>
    <button title={volume ? '静音' : '取消静音'} onClick={() => {
      const player = video.current!
      if (volume) player.muted = true
      else setVolume(player.volume || 1)
    }}>{volume ? <Volume2 /> : <VolumeX />}</button>
    <input className="vw-volume" type="range" min={0} max={1} step="any" value={volume} aria-label="音量"
      onPointerUp={event => event.currentTarget.blur()} onChange={event => setVolume(event.target.valueAsNumber)} />
    {document.pictureInPictureEnabled && <button className="vw-pip" title="画中画" disabled={!duration} onClick={() => {
      void (document.pictureInPictureElement ? document.exitPictureInPicture() : video.current!.requestPictureInPicture())
        .catch(notifyError)
    }}><PictureInPicture2 /></button>}
    {document.fullscreenEnabled && <button title="全屏播放" disabled={!duration}
      onClick={() => void video.current!.requestFullscreen().catch(notifyError)}><Maximize /></button>}
    <i />
  </>
}

interface CurrentProps {
  props: ViewerProps
  file: FileEntry
  immersive: boolean
  setImmersive: (value: boolean) => void
  inspecting: boolean
  setInspecting: (value: boolean) => void
  swipe: RefObject<Swipe>
}

function Current({ props, file, immersive, setImmersive, inspecting, setInspecting, swipe }: CurrentProps) {
  const { items, index, clipboard, selected } = props
  const item = items[index]
  const movie = file.kind === 'video'
  const video = useRef<HTMLVideoElement>(null)
  const toolbar = useRef<HTMLElement>(null)
  const [failed, setFailed] = useState(false)
  const [videoReady, setVideoReady] = useState(false)
  const [menu, setMenu] = useState<'rating' | 'files' | null>(null)
  const photo = usePhoto(file, !movie && !failed, props.settings.wheelNavigates, delta => {
    if (items[index + delta]) props.go(index + delta)
  }, swipe)
  const ready = movie ? videoReady : Boolean(photo.preview)
  const checked = selected.has(item.path)
  usePrefetch(props, ready && !failed && photo.fitted && !photo.wantsDetail)
  useEffect(() => {
    const player = video.current
    return () => player?.pause()
  }, [])

  function toggleInfo() {
    setInspecting(immersive || !inspecting)
    setImmersive(false)
  }

  function togglePlayback() {
    const player = video.current
    if (player?.paused) void player.play().catch(error => {
      if (error.name !== 'AbortError' && player.isConnected) props.error('无法播放视频')
    })
    else player?.pause()
  }

  function closeMenu() {
    toolbar.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()
    setMenu(null)
  }

  const keyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || document.querySelector('dialog[open]') ||
        (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input:not(.vw-seek, .vw-volume),textarea,select')))) return
    const key = event.key.toLowerCase()
    let action: (() => void) | undefined
    if (event.metaKey && key === 'i') action = toggleInfo
    else if (!movie && event.metaKey && key === '0') action = photo.fit
    else if (!movie && event.metaKey && key === '2') action = () => photo.actual()
    else if (!movie && ['+', '=', '-', '−'].includes(key)) action = () => photo.scale(key === '+' || key === '=' ? 1.25 : 0.8)
    else if (!event.metaKey && key === 'escape') action = menu ? closeMenu : immersive ? () => setImmersive(false) : props.close
    else if (!event.metaKey && key === 'f') action = () => setImmersive(!immersive)
    else if (!event.metaKey && !movie && key === 'z') action = () => photo.peek(true)
    else if (!event.metaKey && movie && key === ' ' && !(event.target instanceof HTMLButtonElement)) action = togglePlayback
    if (!action) return
    event.preventDefault()
    if (event.repeat && !['+', '=', '-', '−'].includes(key)) return
    if (key !== 'escape') setMenu(null)
    action()
  })
  const keyUp = useEffectEvent((event: KeyboardEvent) => {
    if (event.key.toLowerCase() === 'z') photo.peek(false)
  })
  useEffect(() => {
    function dismiss(event: Event) {
      if (!(event.target instanceof Element && event.target.closest('.vw-popup'))) setMenu(null)
    }
    document.addEventListener('keydown', keyDown)
    document.addEventListener('keyup', keyUp)
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('keydown', keyDown)
      document.removeEventListener('keyup', keyUp)
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [])

  function popup(kind: 'rating' | 'files', title: string, icon: ReactNode) {
    return <div className="vw-popup">
      <button title={title} aria-expanded={menu === kind} onClick={() => setMenu(menu === kind ? null : kind)}>{icon}</button>
      {menu === kind && <div className="vw-menu" role="group" aria-label={title} onClick={closeMenu}>
        <MenuActions rating={kind === 'rating'} props={props} file={file} />
      </div>}
    </div>
  }

  const favorite = item.mark === 'favorite'
  const name = clipboard ? '剪贴板' : file.name
  return <>
    <header ref={toolbar} className="vw-tools" data-tauri-drag-region>
      <button className="vw-back" title="返回图库" onClick={props.back}><LayoutGrid size={15} />图库</button>
      <div className="vw-title" data-tauri-drag-region aria-live="polite">
        <strong title={name}><span>{name.slice(0, -10)}</span>{name.slice(-10)}</strong>
        <span>{props.subset && '仅已选　'}{index + 1} / {items.length}</span>
      </div>
      {!clipboard && popup('rating', '评分与标记', <>
        {item.mark === 'rejected' ? <CircleX /> : <Star fill={item.stars ? 'var(--gold)' : 'none'} color={item.stars ? 'var(--gold)' : undefined} />}
        {item.stars > 0 && item.stars}
      </>)}
      <button title="浏览设置  ⌘," onClick={props.openSettings}><Settings /></button>
      {popup('files', '文件操作', <CircleEllipsis />)}
    </header>
    <div className="vw-canvas" data-movie={movie}>
    <div ref={photo.stage} className="vw-stage" data-gpu={photo.gpu} data-pan={!photo.fitted} {...(!movie && !failed ? photo.pointerEvents : {})}>
      {failed ? <div className="vw-failure" role="alert">
        <TriangleAlert /><strong>{movie ? '无法播放视频' : '无法显示图片'}</strong>
        {item.raw && <button className="vw-action" onClick={props.toggleRaw}>查看 {file.isRaw ? 'JPG' : 'RAW'}</button>}
        {!clipboard && <button className="vw-action" onClick={() => reveal(file)}>在 Finder 中显示</button>}
      </div> : movie ? <video playsInline preload="metadata" ref={video} src={mediaURL(file, 0)}
        aria-label={name} onClick={togglePlayback} onLoadedMetadata={() => setVideoReady(true)} onError={() => setFailed(true)} /> : <>
        <img src={mediaURL(file, 2048)} alt={name} draggable={false} style={photo.frame} hidden={!photo.preview || photo.gpu || photo.original}
          onLoad={event => photo.setPreview(pixels(event.currentTarget))} onError={() => setFailed(true)} />
        {photo.fallback && <img src={mediaURL(file, 0)} alt={name} style={photo.frame}
          draggable={false} data-native={photo.native} hidden={!photo.original}
          onLoad={photo.loadedOriginal} onError={photo.failedOriginal} />}
        {photo.wantsDetail && !photo.original && <span className="vw-note vw-loading" role="status">正在载入原图…</span>}
      </>}
      {!failed && !ready && <span className="vw-loading" role="status">正在载入…</span>}
    </div>
    <nav className="vw-dock" aria-label="常用操作">
      <button title="上一项  ←" disabled={index === 0} onClick={() => props.go(index - 1)}><ChevronLeft /></button>
      <button title="下一项  →" disabled={index === items.length - 1} onClick={() => props.go(index + 1)}><ChevronRight /></button>
      {!clipboard && <button title={checked ? '取消选择' : '加入选择'} aria-label={checked ? '取消选择当前项' : '加入选择当前项'}
        aria-pressed={checked} onClick={() => props.select(index, false, true)}><Check /></button>}
      <i />
      {movie && !failed && <Player video={video} toggle={togglePlayback} />}
      {!movie && !failed && <>
        <button title="缩小  −" disabled={!ready || !photo.canReduce} onClick={() => photo.scale(0.8)}><ZoomOut /></button>
        <button className="vw-scale" title="适合窗口  ⌘0" aria-pressed={photo.fitted && !photo.native} onClick={photo.fit}>
          {photo.fitted || photo.native ? '适合' : `${photo.zoom.toFixed(1)}×`}
        </button>
        <button title="放大  +" disabled={!ready || !photo.canEnlarge} onClick={() => photo.scale(1.25)}><ZoomIn /></button>
        <button className="vw-scale" title="原始像素  ⌘2" disabled={!ready || photo.detailFailed} aria-pressed={photo.native}
          onClick={() => photo.actual()}>100%</button>
        <i />
      </>}
      {!clipboard && <button className="vw-favorite" title={favorite ? '取消收藏  U' : '收藏  P'} aria-pressed={favorite}
        onClick={() => props.mark(favorite ? 'none' : 'favorite')}><Heart fill={favorite ? 'currentColor' : 'none'} /></button>}
      <button title="文件信息  ⌘I" aria-pressed={inspecting && !immersive} onClick={toggleInfo}><Info /></button>
      <button title={immersive ? '退出沉浸  Esc' : '沉浸  F'} aria-pressed={immersive} onClick={() => setImmersive(!immersive)}><Scan /></button>
    </nav>
    </div>
  </>
}

export function Viewer(props: ViewerProps) {
  const [immersive, setImmersive] = useState(false)
  const [inspecting, setInspecting] = useState(false)
  const [idle, setIdle] = useState(false)
  const hideTimer = useRef<number | undefined>(undefined)
  const swipe = useRef<Swipe>({ time: 0, distance: 0, fired: false })
  const item = props.items[props.index]
  const movie = item?.kind === 'video'
  function revealTools() {
    clearTimeout(hideTimer.current)
    setIdle(false)
    if (immersive || !movie) hideTimer.current = window.setTimeout(() => setIdle(true), immersive ? 2000 : 3000)
  }
  useEffect(() => {
    revealTools()
    return () => clearTimeout(hideTimer.current)
  }, [immersive, movie, props.index])
  if (!item) return null
  const file = props.showRaw && item.raw ? item.raw : item
  const stripAction = props.filmstripCollapsed ? '展开底片带' : '收起底片带'
  return <div className="vw-root" data-filmstrip={props.settings.filmstripPosition} data-immersive={immersive} data-idle={idle}
    onPointerMove={revealTools} onPointerDown={revealTools} onWheel={revealTools}>
    <div className="vw-main">
      <Current key={identity(file)} file={file} props={props} swipe={swipe} immersive={immersive}
        setImmersive={setImmersive} inspecting={inspecting} setInspecting={setInspecting} />
      {!immersive && inspecting && <aside className="vw-inspector" aria-label="文件信息">
        <Inspector key={identity(file)} props={props} file={file} close={() => setInspecting(false)} />
      </aside>}
      {!immersive && <div className="vw-rail">
        {!props.filmstripCollapsed && <Filmstrip {...props} />}
        <button className="vw-strip-toggle" title={stripAction} aria-label={stripAction}
          aria-expanded={!props.filmstripCollapsed} onClick={props.toggleFilmstrip}>
          <ChevronDown size={16} />
        </button>
      </div>}
    </div>
  </div>
}
