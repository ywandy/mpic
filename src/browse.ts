import type { FileEntry, Library, MediaInfo, MediaItem, Query, RawCandidate } from './types'

export function freshQuery(): Query {
  return { text: '', kind: 'all', mark: 'all', stars: 0, cameras: [], lenses: [], dates: [], sort: 'default', descending: false }
}

const natural = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

// Only a completed scan has a full, collision-checked candidate list.
// A partial source may display a local pair, but can never confirm it.
function localPairs(files: FileEntry[]): RawCandidate[] {
  const groups = new Map<string, FileEntry[]>()
  for (const file of files) {
    if (!file.isRaw && !/\.jp(?:eg?|g)$/i.test(file.name)) continue
    const stem = file.path.slice(0, file.path.lastIndexOf('.'))
    const group = groups.get(stem)
    if (group) group.push(file)
    else groups.set(stem, [file])
  }
  const pairs: RawCandidate[] = []
  for (const group of groups.values()) {
    if (group.length !== 2 || group[0].isRaw === group[1].isRaw) continue
    const [primary, raw] = group[0].isRaw ? [group[1], group[0]] : group
    pairs.push({ primary: primary.key, key: raw.key, directory: primary.path.slice(0, -primary.name.length), level: 1 })
  }
  return pairs
}

export function groupFiles(files: FileEntry[], records: Library['records'], split: Set<string>, context?: RawCandidate[]): MediaItem[] {
  const source = new Map(files.map(file => [file.key, file]))
  const pairs = new Map<string, MediaItem>()
  const separated = new Map<string, FileEntry>()
  for (const candidate of context ?? localPairs(files)) {
    const primary = source.get(candidate.primary)
    const raw = candidate.file ?? source.get(candidate.key)
    if (!primary || !raw) continue
    const left = records[primary.key], right = records[raw.key]
    if (left && right && (left.mark !== right.mark || left.stars !== right.stars)) continue
    if (split.has(primary.key) || split.has(raw.key)) {
      separated.set(primary.key, raw)
      separated.set(raw.key, primary)
      continue
    }
    const record = left ?? right
    const item = { ...primary, raw, confirmed: !!context, rawOutside: !source.has(raw.key),
      mark: record?.mark ?? 'none', stars: record?.stars ?? 0 }
    pairs.set(primary.key, item)
    pairs.set(raw.key, item)
  }
  const seen = new Set<string>()
  const items: MediaItem[] = []
  for (const file of files) {
    const pair = pairs.get(file.key)
    if (pair && seen.has(pair.key)) continue
    const record = records[file.key]
    if (pair) seen.add(pair.key)
    items.push(pair ?? { ...file, confirmed: !!context && separated.has(file.key), rawOutside: !!context && separated.has(file.key) && !source.has(separated.get(file.key)!.key), separated: separated.get(file.key), mark: record?.mark ?? 'none', stars: record?.stars ?? 0 })
  }
  return items
}

export function filterItems(items: MediaItem[], query: Query, details: Record<string, MediaInfo>): MediaItem[] {
  const text = query.text.trim().toLowerCase()
  const visible = items.filter(item => {
    if (query.kind === 'raw' ? !item.raw && !item.isRaw : query.kind !== 'all' && query.kind !== item.kind) return false
    if (text && !item.name.toLowerCase().includes(text) && !item.raw?.name.toLowerCase().includes(text)) return false
    if ((query.mark !== 'all' && query.mark !== item.mark) || item.stars < query.stars) return false
    const info = details[item.path]
    if (query.cameras.length && (!info || !query.cameras.includes(info.camera || '未知'))) return false
    if (query.lenses.length && (!info || !query.lenses.includes(info.lens || '未知'))) return false
    if (query.dates.length && (!info || !query.dates.includes(info.taken?.slice(0, 10) || '未知'))) return false
    return true
  })
  if (query.sort === 'default') return visible
  const direction = query.descending ? -1 : 1
  const value = (item: MediaItem) => {
    switch (query.sort) {
      case 'size': return item.bytes + (item.raw?.bytes ?? 0)
      case 'modified': return Math.max(item.modified, item.raw?.modified ?? 0)
      case 'taken': return details[item.path]?.taken || null
      default: return item.name
    }
  }
  return visible.sort((first, second) => {
    const left = value(first), right = value(second)
    if (left === null && right !== null) return 1
    if (right === null && left !== null) return -1
    const comparison = typeof left === 'number' && typeof right === 'number' ? left - right : natural.compare(String(left), String(right))
    return direction * comparison || natural.compare(first.name, second.name) || first.path.localeCompare(second.path)
  })
}

export function originals(items: MediaItem[]): FileEntry[] {
  return items.flatMap(item => item.raw ? [item, item.raw] : [item])
}

export function locate(items: MediaItem[], path: string | undefined, fallback: number) {
  const index = path ? items.findIndex(item => item.path === path || item.raw?.path === path) : -1
  return index >= 0 ? index : Math.max(0, Math.min(fallback, items.length - 1))
}

export function sameSelection(previous: MediaItem | undefined, next: MediaItem) {
  return previous?.key === next.key && previous.version === next.version
    && previous.raw?.key === next.raw?.key && previous.raw?.version === next.raw?.version
    && previous.separated?.key === next.separated?.key && previous.separated?.version === next.separated?.version
}

export function retainedSelection(previous: MediaItem[], next: MediaItem[]) {
  const byKey = new Map(previous.map(item => [item.key, item]))
  return new Set(next.filter(item => sameSelection(byKey.get(item.key), item)).map(item => item.path))
}

export function selectRange(items: MediaItem[], anchor: string | undefined, index: number) {
  const start = locate(items, anchor, index)
  return new Set(items.slice(Math.min(start, index), Math.max(start, index) + 1).map(item => item.path))
}

export function viewerItems(original: MediaItem[], records: Library['records'], split: Set<string>, invalid: Set<string>, removed: Set<string>) {
  const items: MediaItem[] = []
  const seen = new Set<string>()
  const present = new Set(original.map(item => item.key))
  function add(file: FileEntry, raw?: FileEntry, separated?: FileEntry, source?: MediaItem) {
    if (seen.has(file.key) || removed.has(file.key)) return
    seen.add(file.key)
    if (raw) seen.add(raw.key)
    const record = records[file.key] ?? (raw && records[raw.key])
    items.push({ ...file, raw, separated, rawOutside: source?.rawOutside, confirmed: source?.confirmed,
      mark: record?.mark ?? 'none', stars: record?.stars ?? 0 })
  }
  for (const item of original) {
    const other = item.raw ?? item.separated
    if (!other) { add(item); continue }
    const [jpg, raw] = item.isRaw ? [other, item] : [item, other]
    const left = records[jpg.key], right = records[raw.key]
    const conflict = left && right && (left.mark !== right.mark || left.stars !== right.stars)
    const lost = conflict || [jpg, raw].some(file => invalid.has(file.key) || removed.has(file.key))
    if (lost || split.has(jpg.key) || split.has(raw.key)) {
      add(item, undefined, lost ? undefined : other, item)
      if (item.raw && !item.rawOutside) add(raw, undefined, lost ? undefined : jpg, item)
    } else if (item.raw || item.rawOutside || present.has(other.key)) add(jpg, raw, undefined, item)
    else add(item)
  }
  return items
}
