;(async () => {
  const get = selector => document.querySelector(selector)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const results = []
  const report = payload => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {event: 'smoke-result', payload})
  const started = performance.now()
  let waiting = 'startup'
  if (window.__TAURI_INTERNALS__.metadata.currentWindow.label === 'main') setTimeout(() => report({status:'TIMEOUT', waiting, results, visibility:document.visibilityState}), 110000)
  async function wait(label, check, timeout = 8000) {
    waiting = label
    const limit = performance.now() + timeout
    while (performance.now() < limit) {
      if (check()) { results.push(label); return }
      await pause(60)
    }
    throw new Error(label + ' · ' + (get('.mg-footer')?.innerText ?? ''))
  }
  const key = (value, meta = false) => document.body.dispatchEvent(new KeyboardEvent('keydown', {key:value,metaKey:meta,bubbles:true,cancelable:true}))
  const zoomed = () => get('.vw-stage')?.dataset.pan === 'true'
  const current = name => get('.vw-title')?.textContent.includes(name) && get('.vw-stage img')?.naturalWidth
  const mediaTiles = () => document.querySelectorAll('.mg-tile:not(.mg-folder)')
  const pick = index => mediaTiles()[index].querySelector('[data-toggle]').click()
  const clickText = (selector, text) => [...document.querySelectorAll(selector)].find(button => button.textContent === text).click()
  const openTrash = () => key('Backspace',true)
  try {
    const ipc = window.__TAURI_INTERNALS__
    const label = ipc.metadata.currentWindow.label
    const emit = (event, payload) => ipc.invoke('plugin:event|emit', { event, payload })
    const fixture = kind => ipc.invoke('smoke_fixture', {kind})
    const capture = async name => {
      await pause(300)
      await fixture(name)
      await pause(300)
    }
    if (label !== 'main') {
      if (!await ipc.invoke('smoke_external')) {
        await wait('gallery viewer', () => get('.vw-title')?.textContent)
        if (get('.vw-title').textContent.includes('/ 5')) {
          await wait('viewer inherits selection', () => current('001.jpg') &&
            document.querySelectorAll('.vw-thumb[aria-label*="已选"]').length === 5)
          openTrash()
          await wait('trash only current photo', () => get('.trash-dialog')?.textContent.includes('1 项，1 个文件') &&
            get('.trash-dialog .trash-list strong')?.textContent === '001.jpg')
          document.activeElement.click()
          await wait('dismiss viewer trash', () => !get('dialog[open]'))
          await capture('viewer.png')
          key('p')
          await emit('smoke-child', {label, subset:true, results})
          return
        }
        await wait('gallery photo', () => current('01 灰阶'))
        await emit('smoke-child', {label, results})
        return
      }
      await wait('image', () => get('.vw-stage img')?.naturalWidth > 0)
      await wait('folder scan', () => get('.vw-title')?.textContent.includes('/ 4'))
      get('.vw-stage').dispatchEvent(new WheelEvent('wheel', {clientX:400, clientY:300, deltaMode:1, deltaY:-1, cancelable:true}))
      await wait('wheel zoom', zoomed)
      get('.vw-dock button[title^="适合窗口"]').click()
      await wait('dock fit', () => !zoomed())
      get('button[title^="浏览设置"]').click()
      await wait('settings page', () => get('.settings-page'))
      get('[aria-label="文件栏位置"] button:nth-child(2)').click()
      get('[aria-label="返回设置前页面"]').click()
      await wait('strip on right', () => !get('.settings-page') && get('.vw-root')?.dataset.filmstrip === 'right')
      key('i',true)
      await wait('EXIF', () => get('.vw-inspector')?.textContent.includes('1/125'))
      key('f')
      await wait('immersive', () => get('.vw-root')?.dataset.immersive === 'true')
      key('Escape')
      await wait('leave immersive', () => get('.vw-root')?.dataset.immersive === 'false')
      key('ArrowRight')
      await wait('PNG', () => current('02.png'))
      key('ArrowRight')
      await wait('video metadata', () => get('video')?.duration > 1 && get('button[title^="播放"]')?.disabled === false)
      const video = get('video')
      if (video.controls) throw new Error('native controls dim the picture')
      await wait('unobstructed video', () => get('.vw-dock').getBoundingClientRect().top >= video.getBoundingClientRect().bottom)
      video.muted = true
      get('button[title^="播放"]').click()
      await wait('video playback', () => video.currentTime > 0.25 && get('.vw-seek').valueAsNumber > 0.25)
      key(' ')
      await wait('video pause', () => video.paused && get('button[title^="播放"]'))
      const slider = get('.vw-seek')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, 5)
      slider.dispatchEvent(new Event('input', {bubbles:true}))
      await wait('video seek', () => video.currentTime >= 4.9 && !video.seeking)
      await emit('smoke-child', {label, results, external: true})
      key('Escape')
      return
    }
    const children = []
    const handler = ipc.transformCallback(event => children.push(event.payload))
    await ipc.invoke('plugin:event|listen', {event: 'smoke-child', target:{kind:'Any'}, handler})
    await wait('main welcome', () => get('.welcome'))
    await wait('external viewer isolated', () => children.some(child => child.external) && get('.welcome'), 30000)
    results.push(...children[0].results)
    get('.welcome .gear').click()
    await wait('shared strip position', () => get('[aria-label="文件栏位置"] button:nth-child(2)')?.ariaPressed === 'true')
    get('[aria-label="文件栏位置"]').closest('main, dialog').querySelector('header button').click()
    await wait('back to welcome', () => !get('[aria-label="文件栏位置"]') && get('.welcome'))
    if (navigator.platform.startsWith('Mac')) {
      await emit('smoke-folder-drop', null)
      await wait('drop folder', () => get('.mg-branch[data-active=true]')?.textContent.includes('media') && mediaTiles().length === 4)
      get('.mg-folder').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))
      await wait('open subfolder', () => get('.mg-title')?.textContent === '旅行' && get('.mg-folder')?.textContent === '海边')
      get('[aria-label="返回上一级"]').click()
      await wait('back to root', () => mediaTiles().length === 4 && !get('[aria-label="返回上一级"]'))
      mediaTiles()[0].click()
      await wait('open viewer from gallery', () => children.length === 2)
    }
    await wait('thumbnails', () => [...document.querySelectorAll('.mg-image img')].filter(image => image.naturalWidth > 0).length === 4)
    const tile = mediaTiles()[0]
    key('Escape')
    await wait('clear selection', () => !get('.mg-tile[aria-selected=true]'))
    pick(0)
    await wait('checked for marking', () => tile.ariaSelected === 'true')
    key('p')
    await wait('mark', () => tile.querySelector('.mg-mark'))
    key('z',true)
    await wait('undo', () => !tile.querySelector('.mg-mark'))
    key('e',true)
    await wait('export sheet', () => get('.export-dialog[open]')?.textContent.includes('导出副本'))
    clickText('.export-dialog button', '取消')
    await fixture('folder')
    await wait('raw pairing', () => mediaTiles()[0]?.getAttribute('aria-label')?.includes('001.raw') && !get('.mg-folder'))
    const selected = () => document.querySelectorAll('.mg-tile[aria-selected=true]').length
    if (navigator.platform.startsWith('Mac')) await ipc.invoke('show_gallery')
    get('[title="网格"]').click()
    await pause(600)
    const viewport = get('.mg-viewport')
    const bounds = viewport.getBoundingClientRect()
    const drag = (type, x, y) => viewport.dispatchEvent(new PointerEvent(type, {bubbles:true, pointerId:11, button:0, clientX:x, clientY:y}))
    const top = mediaTiles()[0].getBoundingClientRect().top
    const columns = [...mediaTiles()].filter(item => item.getBoundingClientRect().top === top).length
    const x = mediaTiles()[2].getBoundingClientRect().left + 10
    const y = mediaTiles()[columns].getBoundingClientRect().top + 10
    drag('pointerdown', bounds.left + 4, bounds.top + 4)
    drag('pointermove', x, y)
    drag('pointerup', x, y)
    await wait('marquee selection', () => selected() === 6 && !get('.mg-marquee'))
    await capture('gallery.png')
    clickText('.mg-footer button', '取消选择')
    for (let index = 0; index < 5; index++) pick(index)
    await wait('five selected', () => selected() === 5)
    openTrash()
    await wait('safe trash default', () => get('.trash-dialog')?.textContent.includes('5 项，5 个文件') && document.activeElement?.textContent === '取消')
    get('.trash-dialog input').click()
    await wait('trash includes RAW', () => get('.trash-dialog').textContent.includes('5 项，7 个文件'))
    await capture('manifest.png')
    clickText('.trash-dialog button', '取消')
    await wait('cancel trash', () => !get('dialog[open]'))
    key('Enter')
    await wait('subset viewer', () => children.some(child => child.subset))
    results.push(...children.find(child => child.subset).results)
    await wait('mark synced from viewer', () => mediaTiles()[0].querySelector('.mg-mark'))
    await report({status:'PASSED', results, elapsedMs: Math.round(performance.now() - started)})
  } catch (error) {
    await report({status:'FAILED',results,error:String(error),body:document.body.innerText.slice(0,240),video:get('video')?.error?.message})
  }
})()
