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

export type Mark = 'none' | 'favorite' | 'rejected'
export interface PhotoRecord { path: string; mark: Mark; stars: number }
export interface MediaItem extends FileEntry {
  raw?: FileEntry
  mark: Mark
  stars: number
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
  historyEnabled: boolean
}

export interface Library {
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
  settings: Settings
  updateSettings: (patch: Partial<Settings>) => void
  canUndo: boolean
  mark: (value: Mark) => void
  rate: (stars: number) => void
  undo: () => void
  exportFiles: () => void
  copy: (mode?: 'image' | 'paths' | 'originals') => void
  togglePair: () => void
  canUnpair: boolean
  error: (message: string) => void
}

export interface ViewerProps extends Actions {
  openSettings: () => void
  showRaw: boolean
  toggleRaw: () => void
  go: (index: number) => void
  back: () => void
  clipboard: boolean
  subset: boolean
}

export interface GalleryProps extends Actions {
  title: string
  folder: string | null
  directories: string[]
  temporaryRoot: string | null
  quick: Quick | null
  selected: Set<string>
  select: (index: number, extend: boolean, toggle: boolean) => void
  clear: () => void
  selectAll: () => void
  open: (index?: number) => void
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
