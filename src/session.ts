import * as api from './bridge.ts'
import { filterItems, freshQuery, groupFiles, locate, originals, retainedSelection, sameSelection, selectRange, viewerItems } from './browse.ts'
import type { FileEntry, Library, LibraryChange, Mark, MediaInfo, MediaItem, Query, Quick, RawCandidate, Settings, ViewerSeed } from './types'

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
  filmstripCollapsed = false
  showRaw = false
  scanning = false
  scanError = ''
  completed = false
  query = freshQuery()
  items: MediaItem[] = []
  selected = new Set<string>()
  index = 0
  subset = false
  private original?: MediaItem[]
  details: Record<string, MediaInfo> = {}
  loadingDetails = false
  focusSearch = 0
  private files: FileEntry[] = []
  private sourceLoaded = false
  private candidates?: RawCandidate[]
  private grouped: MediaItem[] = []
  private anchor?: string
  private get split() { return new Set(this.library.split) }
  private invalid = new Set<string>()
  private pendingSettings: Partial<Settings> = {}
  private saving: Partial<Settings> = {}
  private disposed = false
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

  // Keep the latest broadcast intact while this window is saving an optimistic edit.
  get settings() { return { ...this.library.settings, ...this.saving, ...this.pendingSettings } }
  get title() { return this.quick ? collectionNames[this.quick] : this.folder?.split(/[\\/]/).pop() || this.folder || '所选文件' }
  get current() { return this.items[this.index] }
  get hasSource() { return Boolean(this.folder || this.quick || this.files.length) }
  get recursive() { return this.temporary ? this.tempRecursive : Boolean(this.folder && this.settings.recursiveFolders.includes(this.folder)) }
  get canUnpair() { return Boolean(this.current && (this.current.raw || this.current.separated)) }
  get actionItems() {
    if (this.viewing && !this.selected.size) return this.current ? [this.current] : []
    return this.items.filter(item => this.selected.has(item.path))
  }

  private enqueue(task: () => Promise<void>) {
    this.sequence = this.sequence.then(task).catch(this.fail)
    return this.sequence
  }

  dispose() { this.disposed = true; clearTimeout(this.saveTimer) }

  async receive(change: LibraryChange) {
    if (this.disposed || change.revision <= this.library.revision) return
    const gap = change.revision !== this.library.revision + 1
    if (gap) {
      const snapshot = await api.loadLibrary()
      if (this.disposed || snapshot.revision < this.library.revision) return
      this.library = snapshot
      this.invalid = new Set(snapshot.invalid)
    } else {
      const records = change.records ? { ...this.library.records } : this.library.records
      for (const [key, record] of Object.entries(change.records ?? {})) {
        if (record) records[key] = record
        else delete records[key]
      }
      this.library = { ...this.library, records, revision: change.revision,
        canUndo: change.canUndo ?? this.library.canUndo, recent: change.recent ?? this.library.recent,
        split: change.split ?? this.library.split, settings: change.settings ?? this.library.settings,
        removed: change.removed ? [...this.library.removed, ...change.removed] : this.library.removed }
    }
    if (gap || change.removed) {
      const removed = new Set(this.library.removed)
      this.files = this.files.filter(file => !removed.has(file.key))
      this.candidates = this.candidates?.filter(pair => !removed.has(pair.primary) && !removed.has(pair.key))
    }
    if (this.viewing) for (const key of change.invalid ?? []) this.invalid.add(key)
    if (gap || change.records || change.split || change.invalid || change.removed) {
      const focus = this.showRaw ? this.current?.raw?.path : this.current?.path
      const fallback = this.current?.path
      const previous = this.items
      const previousIndex = this.index
      this.regroup()
      this.update(this.grouped.some(item => item.path === focus || item.raw?.path === focus) ? focus : fallback)
      if (change.removed && fallback && this.current?.path !== fallback) {
        const remaining = new Set(this.items.map(item => item.key))
        const survivor = previous[previousIndex]?.raw
        const next = survivor && remaining.has(survivor.key) ? survivor
          : previous.slice(previousIndex + 1).find(item => remaining.has(item.key))
            ?? previous.slice(0, previousIndex).reverse().find(item => remaining.has(item.key))
        if (next) this.index = locate(this.items, next.path, this.index)
      }
      this.showRaw = !!focus && this.current?.raw?.path === focus
      if (this.quick && change.records && !change.removed) this.refresh()
      this.loadDetails(false)
    }
    this.notify()
  }

  private save = () => {
    clearTimeout(this.saveTimer)
    if (!Object.keys(this.pendingSettings).length) return this.sequence
    return this.enqueue(async () => {
      if (!Object.keys(this.pendingSettings).length) return
      const patch = this.pendingSettings
      this.pendingSettings = {}
      this.saving = patch
      try {
        const change = await api.saveSettings(patch)
        this.saving = {}
        if (change.revision <= this.library.revision) this.notify()
        else await this.receive(change)
      } catch (error) {
        this.saving = {}
        const latest = await api.loadLibrary()
        if (latest.revision >= this.library.revision) this.library.settings = latest.settings
        this.notify()
        throw error
      }
    })
  }

  async flushBeforeUpdate() {
    this.remember()
    await this.save()
  }

  toggleFilmstrip = () => {
    this.filmstripCollapsed = !this.filmstripCollapsed
    this.notify()
  }

  updateSettings = (patch: Partial<Settings>) => {
    if (this.viewing && patch.filmstripPosition && patch.filmstripPosition !== this.settings.filmstripPosition) {
      this.filmstripCollapsed = false
    }
    Object.assign(this.pendingSettings, patch)
    clearTimeout(this.saveTimer)
    if (Object.keys(patch).length === 1 && 'gridWidth' in patch) this.saveTimer = window.setTimeout(this.save, 160)
    else void this.save()
    if (patch.waterfall) this.loadDetails()
    this.notify()
  }

  private remember() {
    const folder = this.folder
    if (!this.viewing && folder && this.current && !this.temporary && this.settings.positions[folder] !== this.current.path) {
      this.updateSettings({ positions: { ...this.settings.positions, [folder]: this.current.path } })
    }
  }

  private reset(nextClipboard = false) {
    this.interaction++
    this.remember()
    this.cancelScan()
    this.metadataTicket++
    this.files = []
    this.sourceLoaded = false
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
    this.invalid = new Set(nextClipboard ? [] : this.library.invalid)
    this.anchor = this.original = undefined
    this.subset = false
  }

  private update(focus = this.current?.path, fallback = this.index) {
    let items = filterItems(this.grouped, this.query, this.details)
    if (this.quick === 'favorites') items = items.filter(item => item.mark === 'favorite')
    if (this.quick === 'rated') items = items.filter(item => item.stars > 0)
    const anchor = this.items.find(item => item.path === this.anchor)
    this.anchor = anchor && items.find(item => sameSelection(anchor, item))?.path
    this.selected = retainedSelection(this.items.filter(item => this.selected.has(item.path)), items)
    this.items = items
    this.index = locate(items, focus, fallback)
    if (!this.current?.raw) this.showRaw = false
    this.notify()
  }

  private replace(files: FileEntry[], focus?: string, partial = false, candidates?: RawCandidate[]) {
    this.metadataTicket++
    this.loadingDetails = false
    this.details = {}
    this.files = files
    const present = new Set(files.map(file => file.key))
    this.library.removed = this.library.removed.filter(key => !present.has(key))
    this.original = undefined
    this.candidates = candidates
    this.regroup()
    this.update(focus)
    if (!this.viewing && !this.sourceLoaded && !this.selected.size && this.current) {
      this.selected = new Set([this.current.path])
      this.anchor = this.current.path
    }
    this.sourceLoaded = true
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
      const result = await api.scan(folder, this.recursive, ticket, !this.viewing && !this.files.length && !restore)
      if (ticket !== this.ticket) return
      this.directories = result.directories
      if (opening && !result.files.some(file => file.key === opening.key) && !this.library.removed.includes(opening.key)) {
        this.scanError = '打开的文件已变化，请重新打开。'
        return
      }
      const target = this.current?.path ?? (restore || undefined)
      this.replace(result.files, target, false, result.rawCandidates)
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
    if ('folders' in opened) {
      this.addRoots(opened.folders)
      void api.showGallery().catch(this.fail)
      return
    }
    const first = opened.files[0]
    if (!first) return
    const items = groupFiles(opened.files, this.library.records, this.split)
    void api.openViewer({ items, index: locate(items, first.path, 0), showRaw: first.isRaw,
      temporary: true, subset: false, clipboard: !!opened.clipboard, folder: opened.folder, external: opened.external }).catch(this.fail)
    if (opened.skipped) this.fail(`已跳过 ${opened.skipped} 个不可读取的文件。`)
  }

  startViewer(seed: ViewerSeed) {
    this.reset(seed.clipboard)
    this.temporary = seed.temporary
    this.viewing = true
    this.subset = seed.subset
    this.folder = seed.folder ?? null
    this.original = seed.items
    this.files = originals(seed.items)
    this.regroup()
    this.items = this.grouped
    if (seed.subset) this.selected = retainedSelection(seed.items, this.items)
    const start = seed.items[seed.index]
    this.go(locate(this.items, start?.path, seed.index))
    this.showRaw = seed.showRaw && !!this.current?.raw
    if (this.folder) void this.scanFolder(this.current)
    this.notify()
  }

  private regroup() {
    if (!this.original) {
      const candidates = this.invalid.size ? this.candidates?.filter(pair => !this.invalid.has(pair.primary) && !this.invalid.has(pair.key)) : this.candidates
      this.grouped = groupFiles(this.files, this.library.records, this.split, candidates)
      return
    }
    this.grouped = viewerItems(this.original, this.library.records, this.split, this.invalid, new Set(this.library.removed))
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
    this.updateSettings({folders, lastFolder: this.settings.lastFolder && keep(this.settings.lastFolder) ? this.settings.lastFolder : folders[0] ?? null,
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
      const result = await api.collection(quick, ticket)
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

  rememberSelection = () => {
    const focus = this.current?.key
    const selected = this.actionItems
    const anchor = this.items.find(item => item.path === this.anchor)
    return () => {
      const next = this.items.findIndex(item => item.key === focus)
      if (next >= 0) this.index = next
      this.selected = retainedSelection(selected, this.items)
      this.anchor = anchor && this.items.find(item => sameSelection(anchor, item))?.path
      this.notify()
    }
  }

  setMarqueeSelection = (hits: number[], base: Set<string>, finish: boolean) => {
    this.interaction++
    const selected = new Set(base)
    for (const index of hits) selected.add(this.items[index].path)
    this.selected = selected
    if (finish && hits.length) {
      this.index = hits[0]
      this.anchor = this.items[this.index].path
    }
    this.notify()
  }

  clear = () => { this.interaction++; this.selected = new Set(); this.anchor = undefined; this.notify() }
  selectAll = () => { this.interaction++; this.selected = new Set(this.items.map(item => item.path)); this.notify() }

  open = (index?: number, raw = false) => {
    const subset = index === undefined && this.selected.size > 1
    const items = subset ? this.actionItems : this.items
    if (!items.length) return
    const start = subset ? 0 : index ?? locate(items, this.selected.values().next().value, this.index)
    void api.openViewer({ items, index: start, showRaw: raw, subset, temporary: this.temporary, clipboard: false }).catch(this.fail)
  }

  go = (index: number) => {
    if (!this.items[index]) return
    this.interaction++
    this.index = index
    this.showRaw = false
    if (!this.temporary && this.settings.historyEnabled) {
      const files = originals([this.current])
      void this.enqueue(async () => {
        const { change } = await api.recordChange('visit', files)
        await this.receive(change)
      })
    }
    this.remember()
    this.notify()
  }

  back = () => { void api.showGallery().catch(this.fail) }

  toggleRaw = () => { this.interaction++; this.showRaw = !this.showRaw; this.notify() }
  togglePair = () => {
    const current = this.current
    if (!current) return
    this.interaction++
    const other = current.raw ?? current.separated
    if (!other) return
    const [jpg, raw] = current.isRaw ? [other, current] : [current, other]
    void this.enqueue(() => api.setPairState(jpg, raw, !!current.raw))
  }

  copy = (mode?: 'files' | 'paths' | 'originals') => {
    const items = this.actionItems
    if (!items.length) return
    const files = mode === 'originals' ? originals(items) : this.viewing && this.showRaw
      ? items.map(item => item === this.current && item.raw ? item.raw : item)
      : items
    void api.copyFiles(files, mode ?? 'files').catch(this.fail)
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
      const { change, target: undone } = await api.recordChange(action, originals(items), patch, pairs)
      await this.receive(change)
      if (ticket !== this.ticket || interaction !== this.interaction) return
      if (action === 'forget' && this.quick === 'recent') { this.refresh(); return }
      if (undone) {
        const [key, path] = undone
        const index = this.items.findIndex(item => item.key === key || item.raw?.key === key)
        if (index < 0) this.fail(`已撤销 ${path.split(/[\\/]/).pop()} 的标记`)
        else if (this.viewing) this.go(index)
        else this.select(index, false, false)
      }
      if (this.viewing && patch.mark && patch.mark !== 'none' && this.settings.autoAdvance && target === this.current?.path) this.go(this.index + 1)
      this.notify()
    })
  }
}
