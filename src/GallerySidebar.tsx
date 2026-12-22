import { useEffect, useState } from 'react'
import type { MouseEvent } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderX, FolderPlus, Heart, History, Images, Settings, Star } from 'lucide-react'
import { children } from './bridge'
import type { GalleryProps } from './types'

export function folderName(path: string) {
  return path.split(/[\\/]/).pop() || path
}

function contains(root: string, path: string | null) {
  return path === root || !!path?.startsWith(root.replace(/[\\/]$/, '') + (root.includes('\\') ? '\\' : '/'))
}

export function ancestors(path: string, roots: string[], temporaryRoot: string | null) {
  if (temporaryRoot) roots = [temporaryRoot]
  const paths = [path]
  while (path !== '/' && !roots.includes(path)) {
    const separator = Math.max(path.lastIndexOf('/'),path.lastIndexOf('\\'))
    if (separator < 0) break
    path = path.slice(0,separator) || '/'
    if (!roots.some(root => contains(root, path))) break
    paths.push(path)
  }
  return paths
}

interface SidebarProps {
  gallery: GalleryProps
  context: (event: MouseEvent, path?: string) => void
}

function Branch({ path, depth, gallery, context }: SidebarProps & { path: string; depth: number }) {
  const { folder, browse } = gallery
  const active = folder === path
  const [expanded, setExpanded] = useState(false)
  const [listing, setListing] = useState<string[] | null>()
  const offline = listing === null || (active && !!gallery.scanError && !gallery.items.length && !gallery.scanning)
  useEffect(() => {
    if (path !== folder && contains(path, folder)) setExpanded(true)
  }, [path, folder])
  useEffect(() => {
    if (!expanded) return
    let current = true
    setListing(undefined)
    children(path).then(paths => {
      if (current) setListing(paths)
    }, () => {
      if (current) setListing(null)
    })
    return () => { current = false }
  }, [expanded, path])

  return <>
    <div className="mg-branch" data-active={active} style={{ marginLeft: Math.min(depth, 5) * 13 }}
      onContextMenu={event => context(event, path)} title={path}>
      <button aria-expanded={expanded} aria-label={`${expanded ? '折叠' : '展开'} ${folderName(path)}`}
        onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
      <button aria-current={active} onClick={() => browse(path)}>
        {offline ? <FolderX size={15} /> : <Folder size={15} fill={active ? 'currentColor' : 'none'} />}
        <span className="mg-ellipsis">{folderName(path)}</span>{offline && <small>离线</small>}
      </button>
    </div>
    {expanded && (listing?.length ? listing.map(child =>
      <Branch key={child} path={child} depth={depth + 1} gallery={gallery} context={context} />) :
      <div className="mg-tree-note">{listing === null ? '请检查磁盘连接或权限' : listing ? '没有子文件夹' : '正在读取…'}</div>)}
  </>
}

const collections = [ ['favorites', '收藏', Heart], ['recent', '最近浏览', History], ['rated', '已评分', Star] ] as const

export function GallerySidebar({ gallery, context }: SidebarProps) {
  const { folder, settings, quick } = gallery
  const temporary = gallery.temporaryRoot
  return <aside className="mg-sidebar" aria-label="图库来源">
    <div className="mg-brand" data-tauri-drag-region="">Mpic</div>
    <nav>
      <h3>快速访问</h3>
      {collections.map(([key, label, Icon]) => <button key={key} aria-current={quick === key}
        onClick={() => gallery.browseQuick(key)} onContextMenu={key === 'recent' ? event => context(event) : undefined}>
        <Icon size={15} />{label}
      </button>)}
      <h3>文件夹</h3>
      {temporary && folder && <>
        <Branch key={temporary} path={temporary} depth={0} gallery={gallery} context={context} />
        <button className="mg-pin" onClick={() => gallery.addFolder(folder)}>将此文件夹加入图库</button>
      </>}
      {settings.folders.map(path => <Branch key={path} path={path} depth={0} gallery={gallery} context={context} />)}
    </nav>
    <div className="mg-source-actions">
      <button title="添加文件夹  ⇧⌘O" onClick={() => gallery.addFolder()}><FolderPlus size={16} />添加文件夹</button>
      <button title="打开文件  ⌘O" aria-label="打开文件" onClick={gallery.chooseFiles}><Images size={18} /></button>
      <button title="设置  ⌘," aria-label="设置" onClick={gallery.openSettings}><Settings size={17} /></button>
    </div>
  </aside>
}
