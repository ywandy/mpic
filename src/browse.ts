import type { FileEntry, Library, MediaInfo, MediaItem, Query } from './types'

export function freshQuery(): Query {
  return { text: '', kind: 'all', mark: 'all', stars: 0, cameras: [], lenses: [], dates: [], sort: 'default', descending: false }
}

const natural = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function groupFiles(files: FileEntry[], records: Library['records'], split: Set<string>): MediaItem[] {
  const groups = new Map<string, FileEntry[]>()
  for (const file of files) {
    if (!file.isRaw && !/\.jpe?g$|\.jpe$/i.test(file.name)) continue
    const stem = file.path.slice(0, file.path.lastIndexOf('.'))
    const group = groups.get(stem)
    if (group) group.push(file)
    else groups.set(stem, [file])
  }
  const pairs = new Map<string, [FileEntry, FileEntry]>()
  for (const group of groups.values()) {
    if (group.length !== 2 || group[0].isRaw === group[1].isRaw) continue
    const [primary, raw] = group[0].isRaw ? [group[1], group[0]] : group
    if (split.has(primary.path) || split.has(raw.path)) continue
    const left = records[primary.key], right = records[raw.key]
    if (left && right && (left.mark !== right.mark || left.stars !== right.stars)) continue
    pairs.set(primary.path, [primary, raw])
    pairs.set(raw.path, [primary, raw])
  }
  const seen = new Set<string>()
  const items: MediaItem[] = []
  for (const file of files) {
    const [primary, raw] = pairs.get(file.path) ?? [file]
    if (seen.has(primary.path)) continue
    seen.add(primary.path)
    const record = records[primary.key] ?? (raw && records[raw.key])
    items.push({ ...primary, raw, mark: record?.mark ?? 'none', stars: record?.stars ?? 0 })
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

export function selectRange(items: MediaItem[], anchor: string | undefined, index: number) {
  const start = locate(items, anchor, index)
  return new Set(items.slice(Math.min(start, index), Math.max(start, index) + 1).map(item => item.path))
}
