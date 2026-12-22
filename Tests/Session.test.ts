import assert from 'node:assert/strict'
import test from 'node:test'
import { mockIPC } from '@tauri-apps/api/mocks'
import { Session } from '../src/session.ts'
import type { Settings } from '../src/types.ts'

test('较早的保存回执不能遮盖另一窗口已同步的新文件栏位置', async t => {
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
  const settings: Settings = {
    folders: [], positions: {}, recursiveFolders: [], gridWidth: 184, waterfall: false,
    autoAdvance: false, wheelNavigates: false, historyEnabled: true, theme: 'dark', filmstripPosition: 'bottom',
  }
  let displayed = ''
  const session = new Session({
    revision: 0, settings, split: [], removed: [], records: {}, recent: [], canUndo: false,
  }, () => { displayed = session.settings.filmstripPosition }, error => { throw error })
  session.viewing = true
  mockIPC(async command => {
    assert.equal(command, 'save_settings')
    const local = { revision: 1, origin: 'viewer-1', settings: { ...settings, filmstripPosition: 'left' as const } }
    await session.receive(local)
    await session.receive({ revision: 2, origin: 'main', settings: { ...settings, filmstripPosition: 'right' } })
    return local
  })
  session.updateSettings({ filmstripPosition: 'left' })
  assert.equal(displayed, 'left')
  await session.flushBeforeUpdate()
  assert.equal(session.library.revision, 2)
  assert.equal(displayed, 'right')
})
