export interface FileEntry {
  path: string
  name: string
  key: string
  version: string
  kind: 'image' | 'video'
  isRaw: boolean
  bytes: number
  modified: number
}

export interface RawCandidate {
  primary: string
  key: string
  file?: FileEntry
  level: number
  directory: string
}

export type Mark = 'none' | 'favorite' | 'rejected'
export interface PhotoRecord { path: string; mark: Mark; stars: number }
export interface MediaItem extends FileEntry {
  raw?: FileEntry
  rawOutside?: boolean
  confirmed?: boolean
  separated?: FileEntry
  mark: Mark
  stars: number
}

export interface ViewerSeed {
  items: MediaItem[]
  index: number
  showRaw: boolean
  subset: boolean
  temporary: boolean
  clipboard: boolean
  folder?: string
  external?: string
}

export interface MediaInfo {
  width?: number
  height?: number
  duration?: number
  camera?: string
  lens?: string
  taken?: string
  iso?: string
  shutter?: string
  aperture?: string
  focalLength?: string
}

export interface Settings {
  folders: string[]
  lastFolder?: string | null
  positions: Record<string, string>
  recursiveFolders: string[]
  gridWidth: number
  waterfall: boolean
  autoAdvance: boolean
  wheelNavigates: boolean
  theme: 'system' | 'light' | 'dark'
  filmstripPosition: 'left' | 'right' | 'bottom'
  historyEnabled: boolean
}

export interface LibraryChange {
  revision: number
  origin: string
  records?: Record<string, PhotoRecord | null>
  recent?: Library['recent']
  canUndo?: boolean
  settings?: Settings
  split?: string[]
  invalid?: string[]
  removed?: string[]
}

export interface Library {
  revision: number
  split: string[]
  removed: string[]
  invalid?: string[]
  settings: Settings
  records: Record<string, PhotoRecord>
  recent: { path: string; key: string; rawPath?: string; rawKey?: string }[]
  canUndo: boolean
  warning?: string
}

export type Quick = 'favorites' | 'recent' | 'rated'
export interface Query {
  text: string
  kind: 'all' | 'image' | 'raw' | 'video'
  stars: number
  mark: 'all' | Mark
  cameras: string[]
  lenses: string[]
  dates: string[]
  sort: 'default' | 'name' | 'taken' | 'modified' | 'size'
  descending: boolean
}

interface Actions {
  items: MediaItem[]
  index: number
  selected: Set<string>
  select: (index: number, extend: boolean, toggle: boolean) => void
  settings: Settings
  updateSettings: (patch: Partial<Settings>) => void
  canUndo: boolean
  mark: (value: Mark) => void
  rate: (stars: number) => void
  undo: () => void
  exportFiles: () => void
  trash: () => void
  copy: (mode?: 'files' | 'paths' | 'originals') => void
  togglePair: () => void
  canUnpair: boolean
  error: (message: string) => void
}

export interface ViewerProps extends Actions {
  openSettings: () => void
  filmstripCollapsed: boolean
  toggleFilmstrip: () => void
  showRaw: boolean
  toggleRaw: () => void
  go: (index: number) => void
  back: () => void
  close: () => void
  clipboard: boolean
  subset: boolean
}

export interface GalleryProps extends Actions {
  title: string
  folder: string | null
  directories: string[]
  temporaryRoot: string | null
  quick: Quick | null
  rememberSelection: () => () => void
  setMarqueeSelection: (hits: number[], base: Set<string>, finish: boolean) => void
  clear: () => void
  selectAll: () => void
  open: (index?: number, raw?: boolean) => void
  browse: (path: string) => void
  browseQuick: (quick: Quick) => void
  addFolder: (path?: string) => void
  removeFolder: (path: string) => void
  chooseFiles: () => void
  openSettings: () => void
  forgetRecent: (path?: string) => void
  refresh: () => void
  cancelScan: () => void
  scanning: boolean
  scanError: string
  completed: boolean
  recursive: boolean
  setRecursive: (recursive: boolean) => void
  query: Query
  updateQuery: (patch: Partial<Query>) => void
  resetQuery: () => void
  details: Record<string, MediaInfo>
  loadDetails: () => void
  loadingDetails: boolean
  focusSearch: number
}
