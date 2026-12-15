import * as api from './bridge'
import { filterItems, freshQuery, groupFiles, locate, originals, selectRange } from './browse'
import type { FileEntry, Library, Mark, MediaInfo, MediaItem, Query, Quick, Settings } from './types'

const inFolder = (root: string, path: string) => path === root || path.startsWith(root.replace(/[\\/]$/, '') + (root.includes('\\') ? '\\' : '/'))
const collectionNames = { favorites: '收藏', recent: '最近浏览', rated: '已评分' }

export class Session {
  library: Library
  folder: string | null = null
  directories: string[] = []
  temporaryRoot: string | null = null
  quick: Quick | null = null
  temporary = false
  clipboard = false
  viewing = false
  showRaw = false
  scanning = false
  scanError = ''
  completed = false
  query = freshQuery()
  items: MediaItem[] = []
  selected = new Set<string>()
  index = 0
  subset?: Set<string>
  details: Record<string, MediaInfo> = {}
  loadingDetails = false
  focusSearch = 0
  private files: FileEntry[] = []
  private grouped: MediaItem[] = []
  private anchor?: string
  private returnPath?: string
  private split = new Set<string>()
  private ticket = Date.now()
  private tempRecursive = false
  private metadataTicket = 0
  private interaction = 0
  private sequence = Promise.resolve()
  private readonly notify: () => void
  private readonly fail: (error: unknown) => void
  private saveTimer?: number

  constructor(library: Library, notify: () => void, fail: (error: unknown) => void) {
    this.library = library
    this.notify = notify
    this.fail = fail
  }

  get settings() { return this.library.settings }
  get title() { return this.quick ? collectionNames[this.quick] : this.folder?.split(/[\\/]/).pop() || this.folder || '所选文件' }
  get current() { return this.items[this.index] }
  get hasSource() { return Boolean(this.folder || this.quick || this.files.length) }
  get recursive() { return this.temporary ? this.tempRecursive : Boolean(this.folder && this.settings.recursiveFolders.includes(this.folder)) }
  get canUnpair() { return Boolean(this.current && (this.current.raw || this.split.has(this.current.path))) }
  get actionItems() { return this.viewing && this.current ? [this.current] : this.items.filter(item => this.selected.has(item.path)) }

  private enqueue(task: () => Promise<void>) {
    this.sequence = this.sequence.then(task).catch(this.fail)
    return this.sequence
  }

  async flushBeforeUpdate() {
    clearTimeout(this.saveTimer)
    await this.sequence
    await api.saveSettings(this.settings)
  }

  updateSettings = (patch: Partial<Settings>) => {
    const settings = { ...this.settings, ...patch }
    this.library = { ...this.library, settings }
    clearTimeout(this.saveTimer)
    const persist = () => this.enqueue(() => api.saveSettings(settings))
    if (Object.keys(patch).length === 1 && 'gridWidth' in patch) this.saveTimer = window.setTimeout(persist, 160)
    else void persist()
    if (patch.waterfall) this.loadDetails()
    this.notify()
  }

  private remember() {
    const folder = this.folder
    if (folder && this.current && !this.temporary && this.settings.positions[folder] !== this.current.path) {
      this.updateSettings({ positions: { ...this.settings.positions, [folder]: this.current.path } })
    }
  }

  private reset(nextClipboard = false) {
    this.interaction++
    this.remember()
    if (this.clipboard && !nextClipboard) void api.releaseClipboard().catch(this.fail)
    this.cancelScan()
    this.metadataTicket++
    this.files = []
    this.items = []
    this.grouped = []
    this.query = freshQuery()
    this.details = {}
    this.loadingDetails = this.completed = this.viewing = this.showRaw = false
    this.clipboard = nextClipboard
    this.folder = this.quick = null
    this.directories = []
    this.temporaryRoot = null
    this.temporary = false
    this.tempRecursive = false
    this.scanError = ''
    this.index = 0
    this.selected = new Set()
    this.split.clear()
    this.anchor = this.returnPath = this.subset = undefined
  }

  private update(focus = this.current?.path, fallback = this.index) {
    let items = filterItems(this.grouped, this.query, this.details)
    if (this.quick === 'favorites') items = items.filter(item => item.mark === 'favorite')
    if (this.quick === 'rated') items = items.filter(item => item.stars > 0)
    if (this.subset) items = items.filter(item => this.subset?.has(item.path) || (item.raw && this.subset?.has(item.raw.path)))
    this.items = items
    this.index = locate(items, focus, fallback)
    const visible = new Set(items.map(item => item.path))
    this.selected = new Set([...this.selected].filter(path => visible.has(path)))
    if (this.viewing && !items.length) {
      this.viewing = false
      this.subset = undefined
      this.completed = true
    }
    if (this.viewing && !this.subset && this.current) this.selected = new Set([this.current.path])
    if (!this.current?.raw) this.showRaw = false
    this.notify()
  }

  private replace(files: FileEntry[], focus?: string, partial = false) {
    this.metadataTicket++
    this.loadingDetails = false
    this.details = {}
    this.files = files
    this.grouped = groupFiles(files, this.library.records, this.split)
    this.update(focus)
    if (!this.selected.size && this.current) {
      this.selected = new Set([this.current.path])
      this.anchor = this.current.path
    }
    if (!partial) this.loadDetails(false)
    this.notify()
  }

  loadDetails = (all = true) => {
    if (this.loadingDetails || !this.grouped.length) return
    const full = all || this.settings.waterfall || this.query.sort === 'taken' || this.query.cameras.length + this.query.dates.length + this.query.lenses.length > 0
    if (!full) return
    const tasks = this.grouped.filter(item => !this.details[item.path])
    if (!tasks.length) return
    const ticket = ++this.metadataTicket
    this.loadingDetails = true
    this.notify()
    const data: Record<string, MediaInfo> = {}
    let next = 0
    const read = async () => {
      while (next < tasks.length && ticket === this.metadataTicket) {
        const file = tasks[next++]
        const info: MediaInfo = await api.getInfo(file).catch(() => ({}))
        if (file.raw && !info.taken && ticket === this.metadataTicket) {
          const fallback: MediaInfo = await api.getInfo(file.raw).catch(() => ({}))
          for (const key of ['taken', 'camera', 'lens'] as const) info[key] ||= fallback[key]
        }
        data[file.path] = info
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, tasks.length) }, read)).then(() => {
      if (ticket !== this.metadataTicket) return
      this.details = { ...this.details, ...data }
      this.loadingDetails = false
      if (this.viewing) this.notify()
      else this.update()
    }).catch(this.fail)
  }

  updateQuery = (patch: Partial<Query>) => {
    this.interaction++
    this.completed = false
    this.query = { ...this.query, ...patch }
    this.update()
    this.loadDetails(false)
  }

  resetQuery = () => this.updateQuery(freshQuery())

  cancelScan = () => {
    this.ticket++
    if (this.scanning) void api.cancelScan(this.ticket).catch(this.fail)
    this.scanning = false
    this.notify()
  }

  firstBatch(ticket: number, files: FileEntry[]) {
    if (this.scanning && ticket === this.ticket && !this.files.length && !this.settings.positions[this.folder ?? '']) {
      this.replace(files, undefined, true)
    }
  }

  private async scanFolder(opening?: FileEntry) {
    const folder = this.folder
    if (!folder) return
    const ticket = ++this.ticket
    const restore = !this.temporary && this.settings.positions[folder]
    this.scanning = true
    this.scanError = ''
    this.notify()
    try {
      const result = await api.scan(folder, this.recursive, ticket)
      if (ticket !== this.ticket) return
      this.directories = result.directories
      if (opening && !result.files.some(file => file.key === opening.key)) result.files.unshift(opening)
      const target = this.current?.path ?? (restore || undefined)
      this.replace(result.files, target)
      if (opening && this.current?.raw?.path === opening.path) this.showRaw = true
      if (result.skipped) this.scanError = `有 ${result.skipped} 项不可访问，已跳过。`
    } catch (error) {
      if (ticket === this.ticket) this.scanError = String(error)
    } finally {
      if (ticket === this.ticket) { this.scanning = false; this.notify() }
    }
  }

  restore = () => {
    const { folders, lastFolder } = this.settings
    const path = lastFolder && folders.some(root => inFolder(root, lastFolder)) ? lastFolder : folders[0]
    if (path) this.browse(path)
    else if (this.library.recent.length) this.browseQuick('recent')
    else if (Object.values(this.library.records).some(record => record.mark === 'favorite')) this.browseQuick('favorites')
    else if (Object.values(this.library.records).some(record => record.stars)) this.browseQuick('rated')
    else this.notify()
  }

  accept = (opened: api.Opened) => {
    if (!opened) return
    if ('folders' in opened) { this.addRoots(opened.folders); return }
    const first = opened.files[0]
    if (!first) return
    this.reset(Boolean(opened.clipboard))
    this.temporary = true
    this.viewing = true
    const folder = opened.folder ?? null
    this.folder = folder
    if (folder && !this.settings.folders.some(root => inFolder(root, folder))) this.temporaryRoot = folder
    this.replace(opened.files, first.path)
    this.showRaw = this.current?.raw?.path === first.path
    if (this.folder) void this.scanFolder(first)
    if (opened.skipped) this.fail(`已跳过 ${opened.skipped} 个不可读取的文件。`)
  }

  chooseFiles = () => { void api.choose('file').then(this.accept).catch(this.fail) }
  paste = () => { void api.paste().then(this.accept).catch(this.fail) }

  private addRoots(paths: string[]) {
    if (!paths.length) return
    this.updateSettings({folders: [...new Set([...this.settings.folders, ...paths])]})
    this.browse(paths[0])
  }

  addFolder = (path?: string) => {
    if (path) this.addRoots([path])
    else void api.choose('folder').then(this.accept).catch(this.fail)
  }

  removeFolder = (path: string) => {
    const folders = this.settings.folders.filter(folder => folder !== path)
    const keep = (folder: string) => folders.some(root => inFolder(root, folder))
    const reset = this.folder && !this.temporary && (path === this.folder || !keep(this.folder))
    if (reset) this.reset()
    this.updateSettings({folders, lastFolder: this.settings.lastFolder && keep(this.settings.lastFolder) ? this.settings.lastFolder : folders[0],
      positions: Object.fromEntries(Object.entries(this.settings.positions).filter(([folder]) => keep(folder))),
      recursiveFolders: this.settings.recursiveFolders.filter(keep)})
    if (reset) this.restore()
  }

  browse = (path: string) => {
    const root = this.temporaryRoot
    this.reset()
    this.folder = path
    this.temporary = !this.settings.folders.some(root => inFolder(root, path))
    if (this.temporary) this.temporaryRoot = root && inFolder(root, path) ? root : path
    if (!this.temporary) this.updateSettings({lastFolder: path})
    void this.scanFolder()
  }

  browseQuick = (quick: Quick) => {
    this.reset()
    this.quick = quick
    void this.loadCollection(quick)
  }

  private async loadCollection(quick: Quick) {
    const ticket = ++this.ticket
    this.scanning = true
    this.notify()
    try {
      const result = await api.collection(quick)
      if (ticket !== this.ticket) return
      this.scanError = result.skipped ? `${result.skipped} 个原件已离线或发生变更。` : ''
      this.replace(result.files, this.current?.path)
    } catch (error) { if (ticket === this.ticket) this.scanError = String(error) }
    finally { if (ticket === this.ticket) { this.scanning = false; this.notify() } }
  }

  refresh = () => {
    if (this.folder) void this.scanFolder()
    else if (this.quick) void this.loadCollection(this.quick)
    else if (!this.clipboard && this.files.length) {
      const ticket = ++this.ticket
      void api.refreshFiles(this.files).then(result => {
        if (ticket === this.ticket) this.replace(result.files, this.current?.path)
      }).catch(this.fail)
    }
  }

  setRecursive = (value: boolean) => {
    if (!this.folder) return
    const recursiveFolders = this.settings.recursiveFolders.filter(path => path !== this.folder)
    if (value) recursiveFolders.push(this.folder)
    if (this.temporary) this.tempRecursive = value
    else this.updateSettings({ recursiveFolders })
    void this.scanFolder()
  }

  select = (index: number, extend: boolean, toggle: boolean) => {
    const item = this.items[index]
    if (!item) return
    this.interaction++
    this.index = index
    if (extend) this.selected = selectRange(this.items, this.anchor, index)
    else {
      this.anchor = item.path
      const selected = toggle ? new Set(this.selected) : new Set<string>()
      if (!selected.delete(item.path)) selected.add(item.path)
      this.selected = selected
    }
    this.notify()
  }

  clear = () => { this.interaction++; this.selected = new Set(); this.anchor = undefined; this.notify() }
  selectAll = () => { this.interaction++; this.selected = new Set(this.items.map(item => item.path)); this.notify() }

  open = (index?: number) => {
    if (!this.items.length) return
    if (index === undefined && this.selected.size > 1) {
      this.returnPath = this.current.path
      this.subset = new Set(this.selected)
      this.update(this.current.path)
    } else if (index === undefined && this.selected.size === 1) {
      index = locate(this.items, this.selected.values().next().value, this.index)
    }
    this.viewing = true
    this.go(index ?? this.index)
  }

  go = (index: number) => {
    if (!this.items[index]) return
    this.interaction++
    this.index = index
    this.showRaw = false
    if (!this.subset) this.selected = new Set([this.current.path])
    if (!this.temporary && this.settings.historyEnabled) {
      const files = originals([this.current])
      void this.enqueue(async () => {
        const { library } = await api.recordChange('visit', files)
        this.library = { ...this.library, recent: library.recent }
      })
    }
    this.remember()
    this.notify()
  }

  back = () => {
    this.interaction++
    if (this.clipboard) { this.reset(); this.restore(); return }
    this.viewing = this.showRaw = false
    this.subset = undefined
    this.update(this.returnPath ?? this.current?.path)
    this.returnPath = undefined
    this.anchor = this.current?.path
    this.remember()
  }

  toggleRaw = () => { this.interaction++; this.showRaw = !this.showRaw; this.notify() }
  togglePair = () => {
    const current = this.current
    if (!current) return
    this.interaction++
    if (current.raw) {
      this.split.add(current.path)
      this.split.add(current.raw.path)
      if (this.subset) this.subset.add(current.raw.path)
    } else {
      const stem = current.path.slice(0, current.path.lastIndexOf('.'))
      for (const path of this.split) if (path.slice(0, path.lastIndexOf('.')) === stem) this.split.delete(path)
    }
    this.grouped = groupFiles(this.files, this.library.records, this.split)
    this.update(this.showRaw ? current.raw?.path : current.path)
    if (!this.viewing && this.current) this.select(this.index, false, false)
    this.loadDetails(false)
  }

  copy = (mode?: 'image' | 'paths' | 'originals') => {
    const items = this.actionItems
    if (!items.length) return
    const files = mode === 'originals' ? originals(items) : this.viewing && this.showRaw && this.current.raw ? [this.current.raw] : items
    void api.copyFiles(files, mode ?? (this.viewing ? 'image' : 'files')).catch(this.fail)
  }

  mark = (mark: Mark) => this.change('change', { mark })
  rate = (stars: number) => this.change('change', { stars })
  undo = () => this.change('undo', {})
  forgetRecent = (path?: string) => this.change('forget', { path })

  private change(action: 'change' | 'undo' | 'forget', patch: {mark?: Mark; stars?: number; path?: string}) {
    if (this.clipboard) return
    const items = action === 'change' ? this.actionItems : []
    if (action === 'change' && !items.length) return
    const target = this.current?.path
    const ticket = this.ticket
    const interaction = this.interaction
    const pairs = items.flatMap(item => item.raw ? [[item.key, item.raw.key]] : [])
    void this.enqueue(async () => {
      const { library, focus } = await api.recordChange(action, originals(items), patch, pairs)
      this.library = { ...library, settings: this.settings }
      this.grouped = groupFiles(this.files, library.records, this.split)
      if (ticket !== this.ticket || interaction !== this.interaction) { this.update(); return }
      if (action === 'forget' && this.quick === 'recent') { this.refresh(); return }
      if (action === 'undo') this.completed = false
      const resume = focus && this.grouped.some(item => item.path === focus || item.raw?.path === focus) && (!this.subset || this.subset.has(focus))
      const wasViewing = this.viewing
      this.update(resume ? focus : this.current?.path)
      if (action === 'undo' && this.quick && !this.viewing) { this.refresh(); return }
      if (wasViewing && !this.viewing && this.subset === undefined) { this.update(); return }
      if (this.viewing && ticket === this.ticket && patch.mark && patch.mark !== 'none' && this.settings.autoAdvance && target === this.current?.path) this.go(this.index + 1)
      else if (this.viewing && target !== this.current?.path) this.showRaw = false
      if (resume && !this.subset && this.current && (this.current.path === focus || this.current.raw?.path === focus)) this.selected = new Set([this.current.path])
      this.notify()
    })
  }
}
