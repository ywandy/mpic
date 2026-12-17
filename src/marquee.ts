export interface Rect { left: number; top: number; width: number; height: number }

export function rectangle(x: number, y: number, endX: number, endY: number): Rect {
  return { left: Math.min(x, endX), top: Math.min(y, endY), width: Math.abs(x - endX), height: Math.abs(y - endY) }
}

export function hitIndices(tiles: { index: number; top: number; left: number; height: number }[],
  width: number, caption: number, folderCount: number, rect: Rect) {
  const hits: number[] = []
  for (const tile of tiles) {
    if (tile.index < folderCount || tile.left > rect.left + rect.width || tile.left + width < rect.left) continue
    if (tile.top <= rect.top + rect.height && tile.top + tile.height + caption >= rect.top) hits.push(tile.index - folderCount)
  }
  return hits
}

export function edgeSpeed(y: number, height: number) {
  const distance = Math.min(y, height - y)
  if (distance >= 36) return 0
  return Math.min(20, (36 - distance) / 2) * (y < height / 2 ? -1 : 1)
}
