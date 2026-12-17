import { bin } from './TrashDialog'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Folder, Star } from 'lucide-react'
import { reveal } from './bridge'
import type { GalleryProps, Query } from './types'
import { ancestors, folderName } from './GallerySidebar'

export interface Menu {
  kind: 'filters' | 'sort' | 'location' | 'folder' | 'recent' | 'rating' | 'item'
  left: number
  top: number
  path?: string
}

const groups = [['cameras', '相机'], ['lenses', '镜头'], ['dates', '拍摄日期']] as const
const sorts = [['default', '默认顺序'], ['name', '文件名'], ['taken', '拍摄时间'], ['modified', '修改时间'], ['size', '文件大小']] as const

function Filters({ gallery, close }: { gallery: GalleryProps; close: () => void }) {
  const { details, query, updateQuery, loadingDetails } = gallery
  const [expanded, setExpanded] = useState<string>()
  const options = useMemo(() => {
    const cameras = new Set<string>()
    const lenses = new Set<string>()
    const dates = new Set<string>()
    for (const info of Object.values(details)) {
      cameras.add(info.camera || '未知')
      lenses.add(info.lens || '未知')
      dates.add(info.taken?.slice(0, 10) || '未知')
    }
    return { cameras: [...cameras].sort(), lenses: [...lenses].sort(), dates: [...dates].sort() }
  }, [details])

  return <div className="mg-filters">
    <strong>筛选当前范围</strong>
    <label>标记<select value={query.mark} onChange={event => updateQuery({ mark: event.target.value as Query['mark'] })}>
      <option value="all">全部</option><option value="favorite">收藏</option>
      <option value="none">未标记</option><option value="rejected">淘汰</option>
    </select></label>
    <label>星级<select value={query.stars} onChange={event => updateQuery({ stars: Number(event.target.value) })}>
      <option value={0}>不限</option>
      {[1, 2, 3, 4, 5].map(stars => <option key={stars} value={stars}>{stars} 星及以上</option>)}
    </select></label>
    <hr />
    {loadingDetails ? <div role="status">正在读取拍摄信息…</div> : groups.map(([key, label]) => {
      const values = query[key]
      return <div key={key}>
        <button aria-expanded={expanded === key} onClick={() => setExpanded(expanded === key ? undefined : key)}>
          {label}<span className="mg-ellipsis">{values.join('、') || '不限'}</span><ChevronDown size={13} />
        </button>
        {expanded === key && <div className="mg-options" role="group" aria-label={label}>
          <button onClick={() => updateQuery({ [key]: [] })}>不限{!values.length && <Check size={13} />}</button>
          {options[key].map(option => <label key={option}>
            <input type="checkbox" checked={values.includes(option)} onChange={event => updateQuery({
              [key]: event.target.checked ? [...values, option] : values.filter(value => value !== option)
            })} />{option}
          </label>)}
        </div>}
      </div>
    })}
    <hr />
    <div className="mg-filter-actions"><button onClick={gallery.resetQuery}>清除筛选</button>
      <button className="mg-primary" onClick={close}>完成</button></div>
  </div>
}

interface MenuProps {
  menu: Menu
  gallery: GalleryProps
  close: () => void
}

function Commands({ menu, gallery, close }: MenuProps) {
  const { kind, path } = menu
  const { settings, query, updateQuery, selected, items, folder } = gallery
  if (kind === 'filters') return <Filters gallery={gallery} close={close} />
  if (kind === 'sort') return <>
    {sorts.map(([sort, name]) => <button key={sort} onClick={() => {
      if (sort === 'taken') gallery.loadDetails()
      updateQuery({ sort, descending: sort !== 'default' && query.descending })
    }}>{name}{query.sort === sort && <Check size={14} />}</button>)}
    <hr />
    {[false, true].map(descending => <button key={String(descending)} disabled={query.sort === 'default'}
      onClick={() => updateQuery({ descending })}>{descending ? '降序' : '升序'}
      {query.descending === descending && <Check size={14} />}</button>)}
  </>
  if (kind === 'recent') return <button onClick={() => gallery.forgetRecent()}>清空最近浏览</button>
  if (kind === 'folder' && path) return <>
    <button onClick={() => gallery.browse(path)}>打开文件夹</button>
    {settings.folders.includes(path)
      ? <button onClick={() => gallery.removeFolder(path)}>从图库移除（保留文件）</button>
      : <button onClick={() => gallery.addFolder(path)}>固定到图库</button>}
  </>
  if (kind === 'location' && folder) return <>
    {ancestors(folder, settings.folders, gallery.temporaryRoot).map(parent => <button key={parent} title={parent}
      onClick={() => gallery.browse(parent)}><Folder size={15} /><span className="mg-ellipsis">{folderName(parent)}</span></button>)}
    <hr />
    <div className="mg-path">{folder}</div>
  </>

  const file = items.find(item => path ? item.path === path : selected.has(item.path))
  if (!file || !selected.has(file.path)) return null
  return <>
    {kind === 'item' && <><button onClick={() => gallery.open()}>打开</button>
      {selected.size === 1 && file.raw && <button onClick={() => gallery.open(undefined, true)}>打开 RAW</button>}<hr /></>}
    <button onClick={() => gallery.mark('favorite')}>收藏</button>
    <button onClick={() => gallery.mark('rejected')}>标记淘汰</button>
    <button onClick={() => gallery.mark('none')}>清除标记</button>
    <hr />
    <div className="mg-rate" role="group" aria-label="评分">
      {[1, 2, 3, 4, 5].map(stars => <button key={stars} title={`${stars} 星`} aria-label={`${stars} 星`}
        onClick={() => gallery.rate(stars)}><Star size={17} fill={selected.size === 1 && file.stars >= stars ? 'currentColor' : 'none'} /></button>)}
    </div>
    <button onClick={() => gallery.rate(0)}>清除星级</button>
    <hr />
    {selected.size === 1 && gallery.canUnpair && <button onClick={gallery.togglePair}>{file.raw ? '分开显示原件' : '重新配对'}</button>}
    <button onClick={() => gallery.copy()}>复制</button>
    <button onClick={() => gallery.copy('originals')}>复制全部原件</button>
    <button onClick={gallery.exportFiles}>导出副本…</button>
    {kind === 'item' && <button onClick={gallery.trash}>移到{bin}…</button>}
    <button onClick={() => reveal(file)}>在 Finder 中显示</button>
    {gallery.quick === 'recent' && <button onClick={() => gallery.forgetRecent(file.path)}>从最近浏览中移除此项</button>}
  </>
}

export function GalleryMenu(props: MenuProps) {
  const { menu, close } = props
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    function position() {
      dialog.style.left = `${Math.max(8, Math.min(menu.left, innerWidth - dialog.offsetWidth - 8))}px`
      dialog.style.top = `${Math.max(8, Math.min(menu.top, innerHeight - dialog.offsetHeight - 8))}px`
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(dialog)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      dialog.close()
    }
  }, [menu])
  return <dialog ref={ref} className="mg-menu" aria-label={menu.kind === 'filters' ? '筛选当前范围' : '图库操作'}
    onCancel={close} onClick={event => {
      if (event.target === event.currentTarget || (menu.kind !== 'filters' && (event.target as Element).closest('button'))) close()
    }} onKeyDown={event => {
      event.stopPropagation()
      if (menu.kind === 'filters' || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
      event.preventDefault()
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
    }}>
    <Commands {...props} />
  </dialog>
}
