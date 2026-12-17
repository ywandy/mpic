import assert from 'node:assert/strict'
import test from 'node:test'
import { freshQuery, groupFiles, filterItems, retainedSelection, selectRange, locate, originals } from '../src/browse.ts'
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

test('跨目录只使用完整来源给出的候选，拆开范围外原件仍能找回', () => {
  const jpg = files[1], raw = files[0]
  const candidates = [{ primary: jpg.key, key: raw.key, file: raw, level: 3, directory: 'B' }]
  const paired = groupFiles([jpg], {}, new Set(), candidates)
  assert.equal(paired[0].raw, raw)
  assert.equal(paired[0].confirmed, true)
  const split = groupFiles([jpg], {}, new Set([jpg.key]), candidates)
  assert.equal(split.length, 1)
  assert.equal(split[0].separated, raw)
  assert.equal(groupFiles([jpg, raw], {}, new Set([jpg.key]), candidates).length, 2)
  assert.equal(groupFiles(files, {}, new Set())[0].confirmed, false)
})

test('完整来源已排除争用的 RAW 时，筛选和子集不会重新配对', () => {
  const items = groupFiles(files.slice(0, 3), {}, new Set(), [])
  assert.equal(items.length, 3)
  const visible = filterItems(items, { ...freshQuery(), text: '01.jpg' }, {})
  assert.equal(visible.length, 2)
  for (const item of visible) assert.equal(item.raw, undefined)
})

test('刷新只继承主文件和配对成员身份、版本均相同的勾选', () => {
  const [a, b] = groupFiles(files, {}, new Set())
  const replacement = { ...a, key: 'new' }
  assert.deepEqual([...retainedSelection([a,b],[replacement,b])], [b.path])
  assert.equal(retainedSelection([a],[replacement]).size, 0)
  assert.equal(retainedSelection([a],[{...a,version:'2'}]).size, 0)
  assert.equal(retainedSelection([a],[{...a,raw:{...a.raw!,version:'2'}}]).size, 0)
  assert.equal(retainedSelection([a],[{...a,raw:{...a.raw!,key:'new'}}]).size, 0)
  assert.equal(retainedSelection([a],[{...a,raw:undefined}]).size, 0)
})
