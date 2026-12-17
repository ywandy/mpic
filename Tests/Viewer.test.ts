import assert from 'node:assert/strict'
import test from 'node:test'
import { fitView, frameFor, panBy, swipeStep, wheelAction, zoomAt } from '../src/viewerGeometry.ts'

const viewport = { width: 900, height: 600, density: 2 }
const photo = { width: 4000, height: 3000 }

test('适屏完整居中，100% 在 Retina 下按物理像素对齐', () => {
  assert.deepEqual(frameFor(viewport, photo, fitView), { left: 50, top: 0, width: 800, height: 600 })
  const actual = zoomAt(viewport, photo, fitView, 'actual', { x: 601, y: 400 })
  const frame = frameFor(viewport, photo, actual)
  assert.deepEqual(frame, { left: -776.5, top: -600, width: 2000, height: 1500 })
  assert.equal(frameFor({ ...viewport, density: 1 }, photo, actual).width, 4000)
})

test('指针缩放保留锚点，平移不露底，回到适屏清除偏移', () => {
  const zoomed = zoomAt(viewport, photo, fitView, 2, { x: 600, y: 400 })
  assert.deepEqual(frameFor(viewport, photo, zoomed), { left: -500, top: -400, width: 1600, height: 1200 })
  const panned = panBy(viewport, photo, zoomed, 2000, -2000)
  assert.deepEqual(frameFor(viewport, photo, panned), { left: 0, top: -600, width: 1600, height: 1200 })
  assert.deepEqual(zoomAt(viewport, photo, panned, 1), fitView)
})

test('小图原像素可以小于适屏，禁止拖离中心', () => {
  const small = { width: 501, height: 301 }
  const actual = zoomAt(viewport, small, fitView, 'actual')
  assert.deepEqual(frameFor(viewport, small, panBy(viewport, small, actual, 30, -40)),
    { left: 325, top: 225, width: 250.5, height: 150.5 })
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
