import assert from 'node:assert/strict'
import test from 'node:test'
import { manifest, summary, trashTargets } from '../src/trash.ts'
import type { MediaItem } from '../src/types.ts'

const items: MediaItem[] = ['A','B','C'].map(key => ({
  key, name:key + '.jpg', version:'1', path:'/jpg/' + key + '.jpg', kind:'image', isRaw:false,
  mark:'none', stars:0, bytes:1, modified:1,
}))
const plan = { id:'test', rows: items.map((file,index) => ({
  file, other:index < 2 ? { ...file, key:file.key + '-raw', path:'/raw/' + file.key + '.raw', isRaw:true } : undefined, optional:index < 2,
})) }

test('默认 3 项只移走 3 份，手动勾选才列出 5 份，重新打开重置', () => {
  assert.equal(manifest(plan,false).move.length,3)
  assert.equal(manifest(plan,true).move.length,5)
  assert.deepEqual(manifest(plan,false).keep.map(row => row.file.path), ['/raw/A.raw','/raw/B.raw'])
  const unconfirmed = { ...plan, rows:plan.rows.map(row => ({ ...row, optional:false })) }
  assert.equal(manifest(unconfirmed,true).optional.length,0)
  assert.equal(manifest(unconfirmed,true).keep.length,2)
})

test('看图只选正在显示的 RAW，图库只选主文件', () => {
  const file = { ...items[0], raw:plan.rows[0].other, confirmed:true }
  assert.equal(trashTargets([file],true,true)[0].showRaw,true)
  assert.equal(trashTargets([file],false,true)[0].showRaw,false)
})

test('回收结果按确证状态计数，未知单列', () => {
  assert.equal(summary([{path:'A.jpg',status:'moved'},{path:'A.raw',status:'unknown'}]),'已移走 1 个，待核对 1 个')
  assert.equal(summary([{path:'A.jpg',status:'rejected'},{path:'A.raw',status:'skipped'}]),'已拒绝 1 个，已跳过 1 个')
  assert.equal(summary([{path:'B.jpg',status:'unmoved'}]),'未移走 1 个')
})
