import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const work = mkdtempSync(join(tmpdir(), 'mpic-viewer-'))
const file = name => join(work, 'media', name)
try {
  mkdirSync(join(work, 'media'))
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
    'testsrc2=size=6000x4000:rate=1,noise=alls=22:allf=t+u:all_seed=458', '-frames:v', '1', '-q:v', '2', file('01.jpg')])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file('01.jpg'), '-frames:v', '1',
    '-pix_fmt', 'rgb24', '-compression_algo', 'raw', file('02.tiff')])
  copyFileSync('Tests/fixtures/exposure.jpg', file('03.jpg'))
  execFileSync('cargo', ['run', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'custom-protocol,viewer-smoke', '--', file('01.jpg')], {
    env: { ...process.env, MPIC_TEST_DIRECTORY: join(work, 'library'), MPIC_DISABLE_UPDATE_CHECK: '1' },
    stdio: 'inherit',
  })
} finally {
  rmSync(work, { recursive: true, force: true })
}
