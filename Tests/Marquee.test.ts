import assert from 'node:assert/strict'
import test from 'node:test'
import { edgeSpeed, hitIndices, rectangle } from '../src/marquee.ts'

for (const waterfall of [false, true]) {
  test(`${waterfall ? '瀑布流' : '网格'}从任意方向框选，排除文件夹并包含文件名和虚拟行`, () => {
    const tiles = Array.from({length: 301}, (_, index) => ({
      index, left: 20 + 120 * (index % 3), top: Math.floor(index / 3) * 150, height: waterfall && index % 2 ? 85 : 100,
    }))
    const hit = (x: number, y: number) => hitIndices(tiles, 100, 22, 1, rectangle(x, y, 0, 0))
    assert.deepEqual(hit(50, 100), [])
    assert.deepEqual(hit(60, 301), [2, 5])
    assert.deepEqual(hit(380, 280), [0,1,2,3,4])
    assert.equal(hit(380, 16000).length, 300)
    assert.deepEqual(hitIndices(tiles,100,22,1,rectangle(0,150,380,430)), [2,3,4,5,6,7])
    assert.deepEqual(hitIndices(tiles,100,22,1,rectangle(20,255,100,256)), [2])
    assert.equal(new Set([0, 1, ...hitIndices(tiles,100,22,1,rectangle(0,150,380,280))]).size, 5)
  })
}
test('边缘加速有上限，离开边缘停止', () => {
  assert.equal(edgeSpeed(100, 600), 0)
  assert.equal(edgeSpeed(-4, 600), -20)
  assert.equal(edgeSpeed(604, 600), 20)
})
