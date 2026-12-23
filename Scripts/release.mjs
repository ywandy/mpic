import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, createPublicKey, verify } from 'node:crypto'

export function releaseVersion(tag, latest) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) throw new Error('需要 vX.Y.Z 正式标签')
  const version = tag.slice(1)
  if (latest) {
    const previous = releaseVersion(latest).split('.').map(BigInt)
    const differences = version.split('.').map((value, index) => BigInt(value) - previous[index])
    if ((differences.find(value => value !== 0n) ?? 0n) <= 0n) throw new Error('版本必须高于最新发布')
  }
  return version
}

export function prepare(directory, version) {
  const config = join(directory, 'tauri.conf.json')
  const original = JSON.parse(readFileSync(config, 'utf8'))
  for (const file of ['Cargo.toml', 'Cargo.lock']) {
    const path = join(directory, file)
    const contents = readFileSync(path, 'utf8')
    const entry = /(\bname = "mpic"\r?\nversion = ")[^"]+"/
    if (!entry.test(contents)) throw new Error(`无法在 ${file} 定位 mpic 版本`)
    writeFileSync(path, contents.replace(entry, (match, prefix) => `${prefix}${version}"`))
  }
  writeFileSync(config, JSON.stringify({ ...original, version }, null, 2) + '\n')
}

function assetUrl(version, name) {
  return `https://github.com/ywandy/mpic/releases/download/v${version}/${name}`
}

export function downloads(version) {
  const packages = [
    ['macOS 通用版 · DMG', 'mpic-macOS-universal.dmg'],
    ['macOS 通用版 · ZIP', 'mpic-macOS-universal.zip'],
    ['Windows x64 · EXE', 'mpic-windows-x64-setup.exe'],
  ]
  return [
    '## 下载安装包',
    '',
    '| 平台 | GitHub | 代理 |',
    '| --- | --- | --- |',
    ...packages.map(([label, name]) => {
      const url = assetUrl(version, name)
      return `| ${label} | [直连下载](${url}) | [代理下载](https://gh-pxy.ywandy.top/${url}) |`
    }),
    '',
    '**macOS**　将 Mpic.app 拖到「应用程序」后打开。若提示「Apple 无法验证」，请先确认来源可信，点「完成」，再到「系统设置 → 隐私与安全性」找到 Mpic，点「仍要打开」。',
    '',
    `[查看 macOS 安装图解](https://github.com/ywandy/mpic/blob/v${version}/README.md#macos-首次打开)`,
  ].join('\n')
}

export function manifest(directory, version, publicKey) {
  const key = Buffer.from(Buffer.from(publicKey, 'base64').toString().split('\n')[1], 'base64')
  const verifier = createPublicKey({format: 'jwk', key: {kty: 'OKP', crv: 'Ed25519', x: key.subarray(10).toString('base64url')}})
  for (const name of ['mpic-macOS-universal.dmg', 'mpic-macOS-universal.zip']) {
    if (!statSync(join(directory, name)).size) throw new Error(`安装包为空 ${name}`)
  }
  function platform(name) {
    const path = join(directory, name)
    if (!statSync(path).size) throw new Error(`更新包为空 ${name}`)
    const signature = readFileSync(`${path}.sig`, 'utf8').trim()
    const [, encoded, comment, globalSignature] = Buffer.from(signature, 'base64').toString().split(/\r?\n/)
    const signed = Buffer.from(encoded, 'base64')
    const digest = createHash('blake2b512').update(readFileSync(path)).digest()
    const trusted = comment.replace(/^trusted comment: /, '')
    const message = Buffer.concat([signed.subarray(10), Buffer.from(trusted)])
    if (key.length !== 42 || signed.length !== 74 || !signed.subarray(2, 10).equals(key.subarray(2, 10)) ||
      signed.toString('ascii', 0, 2) !== 'ED' || !verify(null, digest, verifier, signed.subarray(10)) ||
      !verify(null, message, verifier, Buffer.from(globalSignature, 'base64')) ||
      !trusted.split('\t').includes(`version:${version}`)) throw new Error(`签名或版本不匹配 ${name}`)
    return { signature, url: assetUrl(version, name) }
  }
  const mac = platform('mpic.app.tar.gz')
  return {
    version,
    pub_date: new Date().toISOString(),
    platforms: { 'darwin-aarch64': mac, 'darwin-x86_64': mac, 'windows-x86_64': platform('mpic-windows-x64-setup.exe') },
  }
}

if (import.meta.main) {
  const operation = process.argv[2]
  const version = releaseVersion(process.env.GITHUB_REF_NAME, process.argv[3])
  if (operation === 'prepare') prepare('src-tauri', version)
  else if (operation === 'downloads') console.log(downloads(version))
  else if (operation === 'manifest') {
    const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
    writeFileSync('dist/latest.json', JSON.stringify(manifest('dist', version, config.plugins.updater.pubkey), null, 2) + '\n')
  } else if (operation !== 'validate') throw new Error('未知发布步骤')
}
