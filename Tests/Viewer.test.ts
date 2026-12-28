import assert from 'node:assert/strict'
import test from 'node:test'
import { inputQueue, swipeStep, wheelAction } from '../src/viewerGeometry.ts'
import type { Input } from '../src/viewerGeometry.ts'

test('预览打开期间保留缩放和拖动的先后顺序，关闭后丢弃未提交事件', async () => {
  const opening = Promise.withResolvers<void>()
  const first = Promise.withResolvers<void>()
  const batches: Input[][] = []
  const queue = inputQueue(opening.promise, inputs => {
    batches.push(inputs)
    return first.promise
  }, assert.fail)
  queue.push({ type: 'scale', factor: 1.25 })
  queue.push({ type: 'pan', x: -10, y: 20 })
  assert.equal(batches.length, 0)
  opening.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(batches, [[{ type: 'scale', factor: 1.25 }, { type: 'pan', x: -10, y: 20 }]])
  queue.push({ type: 'fit' })
  queue.close()
  first.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(batches.length, 1)
})

test('输入积压时每批最多 256 个动作且不丢倍率增量', async () => {
  const batches: number[] = []
  const queue = inputQueue(Promise.resolve(), async inputs => { batches.push(inputs.length) }, assert.fail)
  for (let i = 0; i < 300; i++) queue.push({ type: 'scale', factor: 1.01 })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(batches, [256, 44])
  queue.close()
})

test('横向轻扫越过阈值切一次，惯性结束后可反向切图', () => {
  const swipe = { time: 0, distance: 0, fired: false }
  assert.equal(swipeStep(swipe, 20, 50, 10), 0)
  assert.equal(swipeStep(swipe, 30, 2, 40), 0)
  assert.equal(swipeStep(swipe, 20, 0, 60), 1)
  assert.equal(swipeStep(swipe, 80, 0, 100), 0)
  assert.equal(swipeStep(swipe, -60, 0, 500), -1)
  const trackpad = { time: 0, distance: 0, fired: false, trackpad: true }
  assert.equal(swipeStep(trackpad, 60, 0, 10), 1)
  assert.equal(swipeStep(trackpad, 50, 0, 470), 0)
})

test('滚轮按设置和 Option 临时互换，捏合始终缩放', () => {
  const wheel = { deltaX: 0, deltaY: -3, deltaMode: 1, altKey: false, ctrlKey: false }
  assert.equal(wheelAction(wheel, false), 'zoom')
  assert.equal(wheelAction(wheel, true), 'navigate')
  assert.equal(wheelAction({ ...wheel, altKey: true }, true), 'zoom')
  assert.equal(wheelAction({ ...wheel, altKey: true }, false), 'navigate')
  assert.equal(wheelAction({ ...wheel, ctrlKey: true }, true), 'pinch')
  assert.equal(wheelAction({ ...wheel, deltaMode: 0, deltaY: 100 }, true), 'navigate')
})

test('双指倾斜滚动与平移不会被识别为滚轮刻度', () => {
  const scroll = { deltaMode: 0, deltaX: 1, deltaY: -100, wheelDeltaY: 120, ctrlKey: false, altKey: false }
  assert.equal(wheelAction(scroll, false), 'scroll')
  assert.equal(wheelAction({ ...scroll, deltaX: 0, deltaY: 6, wheelDeltaY: -18 }, true), 'scroll')
  assert.equal(wheelAction({ ...scroll, deltaX: 0, deltaY: -40 }, false), 'zoom')
  assert.equal(wheelAction({ ...scroll, deltaX: 0, deltaY: -40 }, true, 2, true), 'scroll')
  assert.equal(wheelAction({ ...scroll, deltaX: 0, deltaY: 3, wheelDeltaY: -9 }, false, 2, false), 'zoom')
  assert.equal(swipeStep({ time: 0, distance: 0, fired: false }, 65, 60, 40), 0)
})

import { viewerItems } from '../src/browse.ts'
import type { MediaItem } from '../src/types.ts'

test('看图沿用打开列表，拆分、重配和移走只更改相关成员', () => {
  const a: MediaItem = { key:'A', version:'1', name:'A.jpg', path:'A.jpg', kind:'image', isRaw:false, bytes:1, modified:1, mark:'none', stars:0 }
  const raw = { ...a, key:'R', name:'A.raw', path:'raw/A.raw', isRaw:true }
  const pair = { ...a, raw, confirmed:true }
  const split = new Set(['A', 'R'])
  const empty = new Set<string>()
  assert.deepEqual(viewerItems([pair], {}, split, empty, empty).map(i => i.key), ['A','R'])
  assert.equal(viewerItems([{ ...pair, rawOutside:true }], {}, split, empty, empty).length, 1)
  assert.equal(viewerItems([pair], {}, empty, empty, empty)[0].raw, raw)
  assert.equal(viewerItems([pair], {}, empty, split, empty)[0].raw, undefined)
  assert.equal(viewerItems([pair], {}, empty, empty, new Set(['A']))[0].key, 'R')
  assert.equal(viewerItems([{...pair, rawOutside:true}], {}, empty, empty, new Set(['A'])).length, 0)
})
