import assert from 'node:assert/strict'
import test from 'node:test'
import { freshQuery, groupFiles, filterItems, selectRange, locate, originals } from '../src/browse.ts'
import type { FileEntry } from '../src/types.ts'

const files: FileEntry[] = ['A/01.ARW', 'B/01.jpg', 'A/01.JPG', 'A/02.mov', 'A/10.jpg'].map((path, index) => ({
  path, name: path.slice(2), key: path, version: '1', bytes: index + 1, modified: index,
  isRaw: index === 0, kind: index === 3 ? 'video' : 'image',
}))

test('仅合并同目录的唯一组合，并以首个成员的位置排列', () => {
  const items = groupFiles(files, {}, new Set())
  assert.deepEqual(items.map(item => item.path), ['A/01.JPG', 'B/01.jpg', 'A/02.mov', 'A/10.jpg'])
  assert.equal(locate(items, 'A/01.ARW', 2), 0)
  assert.equal(originals(items).length, 5)
  const conflict = { 'A/01.ARW': { path: 'A/01.ARW', mark: 'none' as const, stars: 4 }, 'A/01.JPG': { path: 'A/01.JPG', mark: 'favorite' as const, stars: 0 } }
  assert.equal(groupFiles(files, conflict, new Set()).length, 5)
  assert.equal(groupFiles(files, {}, new Set(['A/01.JPG'])).length, 5)
})

test('组合成员可搜索，类型和拍摄筛选拒绝待验证结果', () => {
  const items = groupFiles(files, {}, new Set())
  const query = { ...freshQuery(), text: '.arw', cameras: ['测试相机'] }
  assert.equal(filterItems(items, query, {}).length, 0)
  assert.equal(filterItems(items, query, { 'A/01.JPG': { camera: '测试相机' } }).length, 1)
  assert.equal(filterItems(items, { ...freshQuery(), kind: 'video' }, {}).length, 1)
  const ordered = filterItems(items, { ...freshQuery(), sort: 'taken', descending: true }, { 'A/10.jpg': { taken: '2026-01-01' } })
  assert.equal(ordered[0].name, '10.jpg')
})

test('多选顺序与选择锚点遵循当前结果', () => {
  const items = groupFiles(files, {}, new Set())
  assert.deepEqual([...selectRange(items, 'B/01.jpg', 3)], ['B/01.jpg', 'A/02.mov', 'A/10.jpg'])
  assert.equal(locate(items, 'missing', 20), 3)
})
