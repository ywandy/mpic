;(async () => {
  const get = selector => document.querySelector(selector)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const results = []
  const report = payload => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {event: 'smoke-result', payload})
  async function wait(label, check) {
    for (let count = 0; count < 80; count++) {
      if (check()) { results.push(label); return }
      await pause(60)
    }
    throw new Error(label)
  }
  const key = (value, meta = false) => document.body.dispatchEvent(new KeyboardEvent('keydown', {key:value,metaKey:meta,bubbles:true,cancelable:true}))
  try {
    await wait('image', () => get('.vw-stage img')?.naturalWidth > 0)
    await wait('folder scan', () => get('.vw-title')?.textContent.includes('/ 4'))
    key('i',true)
    await wait('EXIF', () => get('.vw-inspector')?.textContent.includes('1/125'))
    key('2',true)
    await wait('original', () => get('.vw-stage img:nth-of-type(2)')?.naturalWidth === 1200 || get('button[title^="原始像素"]')?.getAttribute('aria-pressed') === 'true')
    key('f')
    await wait('immersive', () => get('.vw-root')?.dataset.immersive === 'true')
    key('Escape')
    await pause(120)
    key('ArrowRight')
    await wait('PNG', () => get('.vw-title')?.textContent.includes('02.png') && get('.vw-stage img')?.naturalWidth)
    key('ArrowRight')
    await wait('video metadata', () => get('video')?.duration > 1)
    const video = get('video')
    video.muted = true
    await video.play()
    await wait('video playback', () => video.currentTime > 0.25)
    video.currentTime = 2
    await wait('video seek', () => video.currentTime >= 2 && !video.seeking)
    key('Escape')
    await wait('grid', () => document.querySelectorAll('.mg-tile').length === 4)
    await wait('thumbnails', () => [...document.querySelectorAll('.mg-image img')].filter(image => image.naturalWidth > 0).length === 4)
    const tile = get('.mg-tile')
    tile.click()
    await pause(100)
    key('p')
    await wait('mark', () => tile.querySelector('.mg-mark'))
    key('z',true)
    await wait('undo', () => !tile.querySelector('.mg-mark'))
    key('e',true)
    await wait('export sheet', () => get('dialog[open]')?.textContent.includes('导出副本'))
    await report({status:'PASSED', results})
  } catch (error) {
    await report({status:'FAILED',results,error:String(error),body:document.body.innerText.slice(0,240),video:get('video')?.error?.message})
  }
})()
