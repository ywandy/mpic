import { useEffect, useLayoutEffect, useRef, useState, useReducer } from 'react'
import { createRoot } from 'react-dom/client'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ArrowLeft, FolderPlus, Images, Monitor, Moon, Settings as Cog, Sun, Trash2, X } from 'lucide-react'
import { Gallery } from './Gallery'
import { Viewer } from './Viewer'
import { TrashDialog } from './TrashDialog'
import { trashTargets, type Confirmation } from './trash'
import { ExportDialog } from './ExportDialog'
import type { FileEntry, MediaItem, Settings, LibraryChange } from './types'
import { Session } from './session'
import * as api from './bridge'
import './style.css'

if (navigator.platform.startsWith('Mac')) document.documentElement.dataset.macMaterial ??= 'pending'

const frame = getCurrentWindow()
const viewer = frame.label !== 'main'
const closeViewer = () => { void frame.close().catch(api.notifyError) }
const formats = ['jpg','png','gif','tiff','bmp','webp','heic','heif','avif','dng','arw','cr2','cr3','nef','raf','rw2','mp4','mov','m4v']
const appearances = [['system', '跟随系统', Monitor], ['light', '浅色', Sun], ['dark', '深色', Moon]] as const
const filmstripPositions = [['left', '左侧'], ['right', '右侧'], ['bottom', '底部']] as const

function useAppearance(theme?: Settings['theme']) {
  useLayoutEffect(() => {
    if (!theme) return
    const system = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme
    }
    apply()
    void getCurrentWindow().setTheme(theme === 'system' ? null : theme).catch(api.notifyError)
    if (theme !== 'system') return
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])
}

function SettingsPage({ session, close }: { session: Session; close: () => void }) {
  const [format, choose] = useState('jpg')
  const [message, report] = useState('')
  const [pending, wait] = useState(false)
  const [clearing, setClearing] = useState(false)
  const option = (name: 'autoAdvance' | 'historyEnabled', label: string) =>
    <label className="setting"><input type="checkbox" checked={session.settings[name]} onChange={event => session.updateSettings({ [name]: event.target.checked })} />{label}</label>
  async function apply() {
    wait(true)
    try { await api.setDefault(format); report(`已将「Mpic」设为 ${format.toUpperCase()} 的默认应用。`) }
    catch (error) { report(String(error)) }
    finally { wait(false) }
  }
  async function clearCache() {
    setClearing(true)
    try { await api.clearThumbnailCache(); report('小图缓存已清理。') }
    catch (error) { report(String(error)) }
    finally { setClearing(false) }
  }
  return <main className="settings-page">
    <div className="settings-shell">
      <header className="settings-header">
        <button className="settings-back" aria-label="返回设置前页面" onClick={close}><ArrowLeft size={17}/><span>返回</span></button>
        <h1>设置</h1>
        <span aria-hidden="true" />
      </header>
      <section className="settings-section" aria-labelledby="settings-browse">
        <h2 id="settings-browse">浏览</h2>
    <div className="pref-row"><span>外观</span><div role="group" aria-label="外观">
      {appearances.map(([theme, label, Icon]) => <button key={theme} aria-pressed={session.settings.theme === theme}
        onClick={() => session.updateSettings({ theme })}><Icon size={15}/>{label}</button>)}
    </div></div>
    <div className="pref-row pref-filmstrip"><span>文件栏位置</span><div role="group" aria-label="文件栏位置">
      {filmstripPositions.map(([filmstripPosition, label]) => <button key={filmstripPosition}
        aria-pressed={session.settings.filmstripPosition === filmstripPosition}
        onClick={() => session.updateSettings({ filmstripPosition })}>
        <span className="pref-layout" data-position={filmstripPosition} aria-hidden="true"><i/><i/><i/></span>
        {label}
      </button>)}
    </div></div>
    <div className="pref-row"><span>鼠标滚轮</span><div role="group" aria-label="鼠标滚轮">
      <button aria-pressed={!session.settings.wheelNavigates} onClick={() => session.updateSettings({ wheelNavigates: false })}>缩放图片</button>
      <button aria-pressed={session.settings.wheelNavigates} onClick={() => session.updateSettings({ wheelNavigates: true })}>切换图片</button>
    </div></div>
    {option('autoAdvance', '收藏或淘汰后自动切到下一张')}
    {option('historyEnabled', '记录图库最近浏览的 100 项')}
        <p className="pref-help">按住 Option（Alt）滚动可临时切换功能。双指捏合缩放，适屏时横扫换图，放大后滑动平移。</p>
      </section>
      <section className="settings-section" aria-labelledby="settings-default-app">
        <h2 id="settings-default-app">默认打开方式</h2>
        <p>选择要用「Mpic」打开的文件格式，按系统提示确认。</p>
        <footer><select aria-label="文件格式" value={format} disabled={pending} onChange={event => {choose(event.target.value); report('')}}>
      {formats.map(suffix => <option key={suffix} value={suffix}>{suffix.toUpperCase()}</option>)}
        </select><button className="mp-primary" disabled={pending} onClick={apply}>{pending ? '等待确认…' : '设为默认应用'}</button></footer>
      </section>
      <section className="settings-section" aria-labelledby="settings-cache">
        <h2 id="settings-cache">缓存</h2>
        <div className="settings-action">
          <div><strong>小图缓存</strong><p>网格、瀑布流和底片带共用 420px 小图缓存。</p></div>
          <button disabled={clearing} onClick={clearCache}><Trash2 size={15}/>{clearing ? '清理中…' : '清理小图缓存'}</button>
        </div>
      </section>
      {message && <p className="settings-status" role="status">{message}</p>}
    </div>
  </main>
}

function Welcome({ session, settings }: { session: Session; settings: () => void }) {
  return <main className="welcome" data-tauri-drag-region="">
    <button className="gear" aria-label="设置与默认打开方式" title="设置与默认打开方式  ⌘," onClick={settings}><Cog size={18}/></button>
    <img alt="" src={new URL('../src-tauri/icons/shiguang.png', import.meta.url).href} draggable="false" />
    <h1>Mpic</h1><p>将图片、视频或文件夹拖到这里</p>
    <div><button className="mp-primary" onClick={session.chooseFiles} title="打开文件  ⌘O"><Images size={16}/>打开文件</button>
      <button onClick={() => session.addFolder()} title="添加文件夹  ⇧⌘O"><FolderPlus size={17}/>添加文件夹</button></div>
  </main>
}

function UpdateDialog({ session, update, close }: { session: Session; update: api.UpdateInfo; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [installing, setInstalling] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function install() {
    setInstalling(true)
    try {
      await session.flushBeforeUpdate()
      await api.installUpdate(update.version)
    } catch (error) {
      close()
      api.notifyError(error)
    }
  }
  return <dialog ref={dialog} className="preferences" aria-label="软件更新"
    onCancel={event => installing ? event.preventDefault() : close()}>
    <h2>Mpic {update.version} 可用</h2>
    {installing && <p role="status">正在下载、验证并安装更新…</p>}
    <footer>
      <button disabled={installing} onClick={close}>稍后</button>
      {update.can_install && <button disabled={installing} className="mp-primary" onClick={install}>下载并安装</button>}
    </footer>
  </dialog>
}

function App() {
  const [, redraw] = useReducer((value: number) => value + 1, 0)
  const [session, setSession] = useState<Session>()
  useAppearance(session?.settings.theme)
  const [message, report] = useState('')
  const [showSettings, settings] = useState(false)
  const [plan, setPlan] = useState<Confirmation>()
  const preparing = useRef(false)
  function trash() {
    if (!session || showSettings || session.clipboard || preparing.current || document.querySelector('dialog[open]')) return
    const items = viewer ? (session.current ? [session.current] : []) : session.actionItems
    if (!items.length) return
    preparing.current = true
    void api.prepareTrash(trashTargets(items, viewer, session.showRaw)).then(setPlan)
      .catch(api.notifyError).finally(() => { preparing.current = false })
  }
  const [exporting, setExport] = useState<MediaItem[]>()
  const [dropping, setDropping] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<api.UpdateInfo>()
  const checking = useRef(false)
  async function checkUpdate(manual: boolean) {
    if (viewer || showSettings || checking.current || document.querySelector('dialog[open]')) return
    checking.current = true
    if (manual) report('正在检查更新…')
    try {
      const version = await api.checkUpdate()
      if (manual) report(version ? '' : '已是最新版本。')
      if (version && !document.querySelector('dialog[open]')) setUpdateInfo(version)
    } catch (error) {
      if (manual) report(String(error))
    } finally {
      checking.current = false
    }
  }
  useEffect(() => {
    if (!session || showSettings) return
    const timer = window.setTimeout(() => void checkUpdate(false), 3000)
    return () => clearTimeout(timer)
  }, [session, showSettings])
  useEffect(() => {
    const listeners: UnlistenFn[] = []
    let active = true
    const fail = (problem: unknown) => report(String(problem))
    const listener = (event: Event) => fail((event as CustomEvent).detail)
    window.addEventListener('mpic-error', listener)
    let current: Session | undefined
    const pending: LibraryChange[] = []
    async function startup() {
      listeners.push(await listen<LibraryChange>('library-changed', ({ payload }) => {
        if (!active) return
        if (current) void current.receive(payload).catch(fail)
        else pending.push(payload)
      }))
      const library = await api.loadLibrary()
      if (!active) return
      const browser = new Session(library, redraw, fail)
      current = browser
      for (const change of pending) await browser.receive(change)
      if (!active) return
      setSession(browser)
      listeners.push(await frame.onCloseRequested(async () => {
        await browser.flushBeforeUpdate()
      }))
      listeners.push(await listen<{ticket:number;files:FileEntry[]}>('scan-first', event => browser.firstBatch(event.payload.ticket, event.payload.files)))
      if (!viewer) listeners.push(await listen<string>('trash-notice', event => report(event.payload)))
      if (!viewer) listeners.push(await listen('open-files', () => { setDropping(false); void api.pendingFiles().then(browser.accept).catch(fail) }))
      listeners.push(await getCurrentWindow().onDragDropEvent(event => setDropping(['enter','over'].includes(event.payload.type))))
      listeners.push(await listen<string>('menu-action', event => window.dispatchEvent(new CustomEvent('mpic-menu', {detail:event.payload}))))
      if (viewer) {
        const receive = async () => {
          const seed = await api.takeViewerSeed()
          if (active && seed) browser.startViewer(seed)
        }
        listeners.push(await listen('replace-clipboard', () => void receive().catch(fail)))
        await receive()
      } else {
        browser.restore()
        for (let opened = await api.pendingFiles(); opened; opened = await api.pendingFiles()) browser.accept(opened)
      }
    }
    void startup().catch(fail)
    return () => { active = false; current?.dispose(); listeners.forEach(unlisten => unlisten()); window.removeEventListener('mpic-error', listener) }
  }, [])

  useEffect(() => {
    if (!session) return
    const execute = (command: string) => {
      if (showSettings || document.querySelector('dialog[open]')) return
      const editing = document.activeElement?.matches('input, textarea, [contenteditable=true]')
      if (editing && ['copy','paste','select-all','undo'].includes(command)) {
        document.execCommand(command === 'select-all' ? 'selectAll' : command)
        return
      }
      if (viewer && ['open', 'add', 'paste'].includes(command)) {
        void frame.emitTo('main', 'menu-action', command).catch(api.notifyError)
        return
      }
      if (viewer && ['search', 'refresh', 'update'].includes(command)) return
      switch (command) {
        case 'update': void checkUpdate(true); break
        case 'settings': settings(true); break
        case 'open': session.chooseFiles(); break
        case 'add': session.addFolder(); break
        case 'refresh': session.refresh(); break
        case 'trash': if (!editing) trash(); break
        case 'export': if (session.actionItems.length) setExport(session.actionItems); break
        case 'copy': session.copy(); break
        case 'paths': session.copy('paths'); break
        case 'paste': session.paste(); break
        case 'undo': session.undo(); break
        case 'select-all': if (!session.viewing) session.selectAll(); break
        case 'gallery': if (session.viewing) session.back(); break
        case 'search': {
          if (session.viewing) session.back()
          requestAnimationFrame(() => { session.focusSearch++; redraw() })
          break
        }
        case 'info': case 'fit': case 'actual': case 'immersive': {
          if (!session.viewing) return
          const key = { info:'i', fit:'0', actual:'2', immersive:'f' }[command]
          requestAnimationFrame(() => document.dispatchEvent(new KeyboardEvent('keydown', {key, metaKey:command !== 'immersive'})))
        }
      }
    }
    const menu = (event: Event) => execute((event as CustomEvent<string>).detail)
    const keyDown = (event: KeyboardEvent) => {
      if (showSettings) {
        if (event.key.toLowerCase() === 'escape') {
          event.preventDefault()
          settings(false)
        }
        return
      }
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || document.querySelector('dialog[open]')) return
      const key = event.key.toLowerCase()
      const editing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable=true]')
      if (editing) return
      const move = navigator.platform.startsWith('Mac') ? event.metaKey && key === 'backspace'
        : key === 'delete' && !event.ctrlKey && !event.metaKey
      if (move && !event.shiftKey) {
        event.preventDefault()
        if (!event.repeat) trash()
        return
      }
      if (event.metaKey || event.ctrlKey) {
        if (event.metaKey && event.ctrlKey && key === 'f') {
          const frame = getCurrentWindow()
          void frame.isFullscreen().then(value => frame.setFullscreen(!value)).catch(api.notifyError)
          event.preventDefault()
          return
        }
        const command = ({ o:event.shiftKey?'add':'open', ',':'settings', r:'refresh', e:'export', c:event.shiftKey?'paths':'copy', v:'paste', z:'undo', '1':'gallery', f:'search' } as Record<string,string>)[key]
        if (!command || (!session.viewing && key === 'f')) return
        event.preventDefault()
        if (!event.repeat) execute(command)
        return
      }
      if (session.viewing && key.startsWith('arrow')) {
        event.preventDefault()
        session.go(session.index + (key === 'arrowright' || key === 'arrowdown' ? 1 : -1))
        return
      }
      if (event.repeat || session.clipboard) return
      if (key === 'p') session.mark('favorite')
      else if (key === 'x') session.mark('rejected')
      else if (key === 'u') session.mark('none')
      else if (/^[0-5]$/.test(key)) session.rate(Number(key))
      else if (key === 'escape') { report(''); return }
      else return
      event.preventDefault()
    }
    window.addEventListener('mpic-menu', menu)
    window.addEventListener('keydown', keyDown)
    return () => { window.removeEventListener('mpic-menu', menu); window.removeEventListener('keydown', keyDown) }
  }, [session, showSettings])

  const title = session?.showRaw ? session.current?.raw?.name : session?.current?.name
  useEffect(() => {
    if (viewer && (showSettings || title)) void frame.setTitle(showSettings ? '设置' : title!).catch(api.notifyError)
  }, [showSettings, title])
  useEffect(() => {
    if (viewer && session?.viewing && !session.current && !plan) closeViewer()
  }, [session, session?.items.length, plan])
  if (!session || (viewer && !session.current && !plan)) return <div className="starting">{message || '正在打开图库…'}</div>
  const common = {
    items: session.items, index: session.index, settings: session.settings, canUndo: session.library.canUndo,
    updateSettings: session.updateSettings, mark: session.mark, rate: session.rate, undo: session.undo, copy: session.copy,
    selected: session.selected, select: session.select,
    togglePair: session.togglePair, canUnpair: session.canUnpair, error: report,
    trash, exportFiles: () => { if (session.actionItems.length) setExport(session.actionItems) },
  }
  const openSettings = () => settings(true)
  const content = showSettings ? <SettingsPage session={session} close={() => settings(false)} />
    : session.viewing && session.current ? <Viewer {...common} showRaw={session.showRaw} toggleRaw={session.toggleRaw}
      filmstripCollapsed={session.filmstripCollapsed} toggleFilmstrip={session.toggleFilmstrip}
      go={session.go} back={session.back} close={closeViewer} openSettings={openSettings} clipboard={session.clipboard} subset={Boolean(session.subset)} />
    : viewer ? null : session.hasSource ? <Gallery {...common} title={session.title} folder={session.folder} quick={session.quick}
      directories={session.directories} temporaryRoot={session.temporaryRoot}
      rememberSelection={session.rememberSelection} setMarqueeSelection={session.setMarqueeSelection}
      selectAll={session.selectAll} clear={session.clear} open={session.open}
      browse={session.browse} browseQuick={session.browseQuick} addFolder={session.addFolder} removeFolder={session.removeFolder}
      chooseFiles={session.chooseFiles} openSettings={openSettings} forgetRecent={session.forgetRecent}
      refresh={session.refresh} cancelScan={session.cancelScan} scanning={session.scanning} scanError={session.scanError}
      completed={session.completed} recursive={session.recursive} setRecursive={session.setRecursive}
      query={session.query} updateQuery={session.updateQuery} resetQuery={session.resetQuery} details={session.details}
      loadDetails={() => session.loadDetails()} loadingDetails={session.loadingDetails} focusSearch={session.focusSearch} />
    : <Welcome session={session} settings={openSettings} />
  return <>
    {content}
    {plan && <TrashDialog key={plan.id} plan={plan} close={notice => {
      setPlan(undefined)
      if (!notice) return
      if (viewer && !session.current) void frame.emitTo('main', 'trash-notice', notice).catch(api.notifyError)
      else report(notice)
    }} />}
    {updateInfo && <UpdateDialog session={session} update={updateInfo} close={() => setUpdateInfo(undefined)} />}
    {exporting && <ExportDialog items={exporting} onClose={() => setExport(undefined)} />}
    {message && <aside className="mp-message" role="alert">{message}<button aria-label="关闭提示" onClick={() => report('')}><X size={16}/></button></aside>}
    {dropping && <div className="drop-frame" />}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
