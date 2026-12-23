import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { downloads, manifest, prepare, releaseVersion } from '../Scripts/release.mjs'

test('只接受递增的正式版本标签', () => {
  assert.equal(releaseVersion('v1.10.0', 'v1.9.9'), '1.10.0')
  for (const tag of ['main', '0.6.3', 'v0.6', 'v01.0.0', 'v1.0.0-beta.1', 'v1.2.3+test']) {
    assert.throws(() => releaseVersion(tag))
  }
  for (const tag of ['v1.1.9', 'v1.2.0']) assert.throws(() => releaseVersion(tag, 'v1.2.0'))
})

test('Release 直连和代理指向当前标签的同一份安装包', () => {
  const notes = downloads('1.2.3')
  assert.ok(notes.includes('https://github.com/ywandy/mpic/blob/v1.2.3/README.md#macos-首次打开'))
  for (const name of ['mpic-macOS-universal.dmg', 'mpic-macOS-universal.zip', 'mpic-windows-x64-setup.exe']) {
    const url = `https://github.com/ywandy/mpic/releases/download/v1.2.3/${name}`
    assert.ok(notes.includes(`](${url})`))
    assert.ok(notes.includes(`](https://gh-pxy.ywandy.top/${url})`))
  }
})

test('发布版本同步到构建配置和 Cargo 锁文件', context => {
  const directory = mkdtempSync(join(tmpdir(), 'mpic-version-'))
  context.after(() => rmSync(directory, {recursive:true, force:true}))
  for (const name of ['Cargo.toml', 'Cargo.lock', 'tauri.conf.json']) copyFileSync(join('src-tauri', name), join(directory, name))
  prepare(directory, '1.2.3')
  for (const name of ['Cargo.toml', 'Cargo.lock']) {
    assert.match(readFileSync(join(directory, name), 'utf8'), /name = "mpic"\r?\nversion = "1\.2\.3"/)
  }
  assert.equal(JSON.parse(readFileSync(join(directory, 'tauri.conf.json'), 'utf8')).version, '1.2.3')
})

test('使用临时 Tauri 密钥验证跨平台清单，拒绝缺包、版本冒用和内容篡改', context => {
  const directory = mkdtempSync(join(tmpdir(), 'mpic-signer-'))
  context.after(() => rmSync(directory, {recursive:true, force:true}))
  const privateKey = join(directory, 'fixture.key')
  const env = {...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ''}
  delete env.TAURI_SIGNING_PRIVATE_KEY
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH
  const sign = (...args: string[]) => execFileSync(process.execPath, [resolve('node_modules/@tauri-apps/cli/tauri.js'), 'signer', ...args], {
    env, stdio:'pipe',
  })
  sign('generate', '--ci', '-w', privateKey)
  const key = readFileSync(privateKey + '.pub', 'utf8')
  for (const name of ['mpic-macOS-universal.dmg', 'mpic-macOS-universal.zip']) writeFileSync(join(directory, name), name)
  const packages = ['mpic.app.tar.gz', 'mpic-windows-x64-setup.exe']
  for (const name of packages) {
    assert.throws(() => manifest(directory, '1.2.3', key))
    const file = join(directory, name)
    writeFileSync(file, name)
    sign('sign', '--app-version', '1.2.3', '-f', privateKey, file)
  }
  const {platforms} = manifest(directory, '1.2.3', key)
  assert.deepEqual(platforms['darwin-aarch64'], platforms['darwin-x86_64'])
  assert.equal(platforms['windows-x86_64'].url, 'https://github.com/ywandy/mpic/releases/download/v1.2.3/mpic-windows-x64-setup.exe')
  assert.throws(() => manifest(directory, '1.2.4', key))
  writeFileSync(join(directory, packages[0]), 'tampered')
  assert.throws(() => manifest(directory, '1.2.3', key))
})
