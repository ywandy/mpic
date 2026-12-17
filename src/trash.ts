import type { FileEntry, MediaItem } from './types'

export interface Confirmation {
  id: string
  rows: { file: FileEntry; other?: FileEntry; optional: boolean }[]
}

export const statusLabels = {
  moved: '已移走', rejected: '已拒绝', unmoved: '未移走', skipped: '已跳过', unknown: '待核对',
}

export interface TrashResult {
  results: { path: string; status: keyof typeof statusLabels; reason?: string }[]
  warning?: string
}

export function summary(results: TrashResult['results']) {
  const parts: string[] = []
  for (const [status, label] of Object.entries(statusLabels)) {
    const count = results.filter(row => row.status === status).length
    if (count) parts.push(`${label} ${count} 个`)
  }
  return parts.join('，')
}

export function trashTargets(items: MediaItem[], viewer: boolean, showRaw: boolean) {
  return items.map(primary => ({
    primary, raw: primary.raw, showRaw: viewer && showRaw && !!primary.raw, confirmed: !!primary.confirmed,
  }))
}

export function manifest(plan: Confirmation, include: boolean) {
  const move: FileEntry[] = []
  const keep: { file: FileEntry; unconfirmed: boolean }[] = []
  const optional: number[] = []
  plan.rows.forEach(({ file, other, optional: eligible }, index) => {
    move.push(file)
    if (!other) return
    if (eligible) optional.push(index)
    if (eligible && include) move.push(other)
    else keep.push({ file: other, unconfirmed: !eligible })
  })
  return { move, keep, optional }
}
