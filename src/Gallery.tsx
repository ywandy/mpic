import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { ArrowUp, ArrowUpDown, ChevronDown, CircleAlert, CircleX, Columns3, FolderX, Grid2X2, Heart,
  Images, ListFilter, LoaderCircle, Minus, PanelLeft, Plus, RefreshCw, Search, Share, SquareArrowOutUpRight, Star } from 'lucide-react'
import type { GalleryProps } from './types'
import { GalleryGrid } from './GalleryGrid'
import { GalleryMenu, type Menu } from './GalleryMenu'
import { ancestors, folderName, GallerySidebar } from './GallerySidebar'
import './gallery.css'

const kinds = [['all', '全部'], ['image', '图片'], ['raw', 'RAW'], ['video', '视频']] as const

function Empty({ gallery, filtered }: { gallery: GalleryProps; filtered: boolean }) {
  const { scanning, scanError, folder, completed, quick, title } = gallery
  if (scanning) return <div className="mg-empty" role="status"><LoaderCircle className="mg-spin" />正在读取目录…</div>
  if (scanError) return <div className="mg-empty" role="alert">
    <FolderX size={32} /><strong>{folder ? '目录不可用' : '无法读取项目'}</strong>
    {folder && <span>请连接磁盘后重试</span>}<span>{scanError}</span>{folder && <span>{folder}</span>}
    <div><button onClick={gallery.refresh}>重试</button><button onClick={() => gallery.addFolder()}>选择位置…</button></div>
  </div>
  if (completed) return <div className="mg-empty"><strong>已完成本轮选片</strong><div>
    <button disabled={!gallery.canUndo} onClick={gallery.undo}>撤销上次标记</button>
    <button onClick={gallery.resetQuery}>返回全部项目</button>
  </div></div>
  if (filtered) return <div className="mg-empty"><Search size={32} /><strong>没有符合条件的项目</strong>
    <button onClick={gallery.resetQuery}>清空搜索和筛选</button></div>
  return <div className="mg-empty"><Images size={32} />
    <strong>{quick ? `“${title}”中还没有项目` : folder ? '此文件夹没有可浏览的媒体' : '没有可浏览的媒体'}</strong>
    <div>{folder && !gallery.recursive && <button onClick={() => gallery.setRecursive(true)}>查看子文件夹</button>}
      {quick && <button onClick={() => gallery.addFolder()}>添加文件夹…</button>}
      <button onClick={gallery.chooseFiles}>打开文件…</button></div>
  </div>
}

function Footer({ gallery, rating }: { gallery: GalleryProps; rating: (event: MouseEvent) => void }) {
  const { selected, items, settings, updateSettings } = gallery
  const { gridWidth } = settings
  const favorite = selected.size === 1 && items.find(item => selected.has(item.path))?.mark === 'favorite'
  return <footer className="mg-footer">
    {selected.size ? <>
      <span aria-live="polite">已选 {selected.size} 项</span>
      <button onClick={() => gallery.open()}><SquareArrowOutUpRight size={13} />打开</button>
      <button aria-pressed={favorite} onClick={() => gallery.mark(favorite ? 'none' : 'favorite')}>
        <Heart size={14} fill={favorite ? 'currentColor' : 'none'} />收藏</button>
      <button className="mg-rating" onClick={rating} aria-haspopup="dialog"><Star size={15} />评分<ChevronDown size={12} /></button>
      <button onClick={gallery.exportFiles}><Share size={14} />导出副本</button>
      {selected.size > 1 && <button onClick={gallery.clear}><CircleX size={14} aria-hidden="true" />取消选择</button>}
    </> : <><span>{items.length + gallery.directories.length} 项</span>{gallery.canUndo && <button onClick={gallery.undo}>撤销标记</button>}</>}
    <div className="mg-size">
      <button title="缩小缩略图" aria-label="缩小缩略图" disabled={gridWidth <= 112}
        onClick={() => updateSettings({ gridWidth: Math.max(112, gridWidth - 14) })}><Minus size={14} /></button>
      <input type="range" min={112} max={280} value={gridWidth} aria-label="缩略图大小"
        onChange={event => updateSettings({ gridWidth: event.target.valueAsNumber })} />
      <button title="放大缩略图" aria-label="放大缩略图" disabled={gridWidth >= 280}
        onClick={() => updateSettings({ gridWidth: Math.min(280, gridWidth + 14) })}><Plus size={14} /></button>
    </div>
  </footer>
}

export function Gallery(props: GalleryProps) {
  const { query, updateQuery, settings, updateSettings, folder, scanning, scanError, focusSearch } = props
  const [sidebar, setSidebar] = useState(true)
  const [menu, setMenu] = useState<Menu>()
  const search = useRef<HTMLInputElement>(null)
  const lastSearch = useRef(focusSearch)
  const filters = [query.mark !== 'all', query.stars, query.cameras.length, query.lenses.length, query.dates.length].filter(Boolean).length
  const filtered = !!(filters || query.text || query.kind !== 'all')
  const parent = folder && ancestors(folder, settings.folders, props.temporaryRoot)[1]
  const directories = useMemo(() => {
    if (filters || query.kind !== 'all') return []
    const text = query.text.trim().toLowerCase()
    const paths = text ? props.directories.filter(path => folderName(path).toLowerCase().includes(text)) : props.directories
    return query.sort === 'name' && query.descending ? [...paths].reverse() : paths
  }, [props.directories, filters, query])
  const gallery = { ...props, directories }
  const count = props.items.length + directories.length
  const loadDetails = useEffectEvent(() => {
    if (!props.loadingDetails) props.loadDetails()
  })

  useEffect(() => {
    if (!scanning && settings.waterfall && props.items.length) loadDetails()
  }, [settings.waterfall, folder, props.quick, scanning, props.items.length > 0])

  useEffect(() => {
    if (lastSearch.current !== focusSearch && !document.querySelector('dialog[open]')) search.current?.select()
    lastSearch.current = focusSearch
  }, [focusSearch])
  useEffect(() => {
    search.current?.blur()
    setMenu(undefined)
  }, [folder, props.quick])

  function showMenu(event: MouseEvent, kind: Menu['kind']) {
    const rect = event.currentTarget.getBoundingClientRect()
    const left = kind === 'filters' ? rect.right - 300 : rect.left
    setMenu({ kind, left, top: rect.bottom + 5 })
  }

  function folderMenu(event: MouseEvent, path?: string) {
    event.preventDefault()
    setMenu({ kind: path ? 'folder' : 'recent', path, left: event.clientX, top: event.clientY })
  }

  return <div className="mpic-gallery" data-sidebar={sidebar}>
    {sidebar && <GallerySidebar gallery={props} context={folderMenu} />}
    <div className="mg-main">
      <header className="mg-header" data-tauri-drag-region="">
        <button aria-label="切换侧栏" aria-expanded={sidebar} title="切换侧栏" onClick={() => setSidebar(!sidebar)}>
          <PanelLeft size={19} /></button>
        {parent && <button aria-label="返回上一级" title={`返回上一级 · ${folderName(parent)}`} onClick={() => props.browse(parent)}>
          <ArrowUp size={18} /></button>}
        {folder ? <button className="mg-title" title={folder} onClick={event => showMenu(event, 'location')}>
          <span className="mg-ellipsis">{props.title}</span><ChevronDown size={13} /></button> :
          <strong className="mg-title mg-ellipsis" data-tauri-drag-region="">{props.title || '图库'}</strong>}
        <span className="mg-count" data-tauri-drag-region="">{count} 项</span>
        <div className="mg-search"><Search size={15} />
          <input ref={search} type="text" spellCheck={false} aria-label="搜索当前范围的文件名" placeholder="搜索文件名"
            value={query.text} onChange={event => updateQuery({ text: event.target.value })}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Escape' || event.key === 'Enter') {
                event.preventDefault()
                event.stopPropagation()
                if (event.key === 'Escape') updateQuery({ text: '' })
                event.currentTarget.blur()
              }
            }} />
          {query.text && <button aria-label="清空搜索" onClick={() => {
            updateQuery({ text: '' })
            search.current?.focus()
          }}><CircleX size={14} /></button>}
        </div>
        <button title="筛选" aria-label="筛选" data-active={!!filters} onClick={event => {
          showMenu(event, 'filters')
          props.loadDetails()
        }}><ListFilter size={18} /></button>
        <button title="排序方式" aria-label="排序方式" data-active={query.sort !== 'default'}
          onClick={event => showMenu(event, 'sort')}><ArrowUpDown size={16} /></button>
        <div className="mg-layout" role="group" aria-label="布局">
          <button title="网格" aria-label="网格" aria-pressed={!settings.waterfall} onClick={() => updateSettings({ waterfall: false })}>
            <Grid2X2 size={14} /></button>
          <button title="瀑布流" aria-label="瀑布流" aria-pressed={settings.waterfall}
            onClick={() => updateSettings({ waterfall: true })}><Columns3 size={15} /></button>
        </div>
      </header>
      <div className="mg-types">
        {kinds.map(([kind, text]) => <button key={kind} aria-pressed={query.kind === kind}
          onClick={() => updateQuery({ kind })}>{text}</button>)}
        {!!filters && <button className="mg-reset" onClick={props.resetQuery}>清除筛选 ({filters})</button>}
        <span role="status">{scanning ? '正在扫描…' : props.loadingDetails && '正在读取拍摄信息…'}</span>
        {scanning ? <button onClick={props.cancelScan}>停止</button> : <>
          {folder && <label><input type="checkbox" checked={props.recursive}
            onChange={event => props.setRecursive(event.target.checked)} />包含子文件夹</label>}
          <button title="刷新" aria-label="刷新" onClick={props.refresh}><RefreshCw size={16} /></button>
        </>}
      </div>
      {!!count && scanError && <div className="mg-warning" role="alert"><CircleAlert size={16} />
        <span className="mg-ellipsis" title={scanError}>{scanError}</span><button onClick={props.refresh}>重试</button>
        <button onClick={() => props.addFolder()}>选择位置…</button></div>}
      <GalleryGrid key={folder ?? props.quick} gallery={gallery} search={search} folderMenu={folderMenu} context={(event, file) =>
        setMenu({ kind: 'item', path: file.path, left: event.clientX, top: event.clientY })}>
        <Empty gallery={props} filtered={filtered} />
      </GalleryGrid>
      <Footer gallery={gallery} rating={event => showMenu(event, 'rating')} />
    </div>
    {menu && <GalleryMenu gallery={props} menu={menu} close={() => setMenu(undefined)} />}
  </div>
}
