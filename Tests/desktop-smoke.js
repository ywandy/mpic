;(async () => {
  const get = selector => document.querySelector(selector)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const results = []
  const report = payload => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {event: 'smoke-result', payload})
  const started = performance.now()
  let waiting = 'startup'
  setTimeout(() => report({status:'TIMEOUT', waiting, results, visibility:document.visibilityState}), 60000)
  async function wait(label, check) {
    waiting = label
    const limit = performance.now() + 5000
    while (performance.now() < limit) {
      if (check()) { results.push(label); return }
      await pause(60)
    }
    throw new Error(label)
  }
  const key = (value, meta = false) => document.body.dispatchEvent(new KeyboardEvent('keydown', {key:value,metaKey:meta,bubbles:true,cancelable:true}))
  const wheel = (deltaY, options = {}) => get('.vw-stage').dispatchEvent(new WheelEvent('wheel', {
    clientX: 400, clientY: 300, deltaMode: 1, deltaY, cancelable: true, ...options,
  }))
  const swipe = direction => get('.vw-stage').dispatchEvent(new CustomEvent('mpic-swipe', {
    detail: { direction, clientX: 400, clientY: 300 }, bubbles: true,
  }))
  const zoomed = () => get('.vw-stage')?.dataset.pan === 'true'
  const current = name => get('.vw-title')?.textContent.includes(name) && get('.vw-stage img')?.naturalWidth
  const theme = () => document.documentElement.dataset.theme
  const dock = () => get('.vw-dock').getBoundingClientRect()
  const backdrop = selector => {
    const style = getComputedStyle(get(selector))
    return style.backdropFilter || style.webkitBackdropFilter
  }
  const mediaTiles = () => document.querySelectorAll('.mg-tile:not(.mg-folder)')
  const doubleClick = element => element.dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))
  const doubleClickTitle = element => {
    for (const type of ['mousedown','mouseup']) {
      element.dispatchEvent(new MouseEvent(type, {bubbles:true,button:0,detail:2,clientX:340,clientY:25}))
    }
  }
  try {
    await wait('image', () => get('.vw-stage img')?.naturalWidth > 0)
    await wait('folder scan', () => get('.vw-title')?.textContent.includes('/ 4'))
    window.dispatchEvent(new CustomEvent('mpic-menu', {detail:'update'}))
    await wait('smoke updates disabled', () => get('.mp-message')?.textContent.includes('测试版本不检查更新'))
    get('[aria-label="关闭提示"]').click()
    if (navigator.platform.startsWith('Mac')) {
      const root = document.documentElement
      await wait('macOS material', () => ['glass', 'solid'].includes(root.dataset.macMaterial))
      const material = root.dataset.macMaterial
      const width = innerWidth, height = innerHeight
      doubleClickTitle(get('.vw-title'))
      await wait('title zoom', () => innerWidth !== width || innerHeight !== height)
      await pause(350)
      doubleClickTitle(get('.vw-tools'))
      await wait('title restore', () => innerWidth === width && innerHeight === height)
      await wait(`native sidebar ${root.dataset.macSidebar}`, () => ['liquidGlassRegular','sidebar'].includes(root.dataset.macSidebar))
      root.dataset.macMaterial = 'solid'
      await wait('opaque controls', () => backdrop('.vw-dock') === 'none')
      root.dataset.macMaterial = material
      await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {event:'smoke-folder-drop', payload:null})
      await wait('drop folder into viewer', () => get('.mg-branch[data-active=true]')?.textContent.includes('media') &&
        !get('.mg-pin') && !get('.drop-frame') && mediaTiles().length === 4)
      await wait('subfolder before media', () => get('.mg-tile')?.classList.contains('mg-folder') && get('.mg-folder').textContent === '旅行')
      const toggle = get('[aria-label="切换侧栏"]')
      toggle.click()
      await wait('sidebar collapsed', () => !get('.mg-sidebar'))
      toggle.click()
      await wait('sidebar restored', () => get('.mg-sidebar'))
      const sidebar = get('.mg-sidebar')
      if (sidebar.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => frame.translate && frame.translate !== 'none'))) {
        throw new Error('sidebar slides under fixed window controls')
      }
      const transparent = element => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'
      const actions = get('.mg-source-actions')
      const footer = get('.mg-footer')
      await wait('aligned bottom bars', () => actions.getBoundingClientRect().top === footer.getBoundingClientRect().top && actions.offsetHeight === footer.offsetHeight &&
        transparent(footer) && footer.getBoundingClientRect().left > sidebar.getBoundingClientRect().right)
      if (material === 'glass') {
        await wait('native sidebar exposed', () => transparent(root) && transparent(get('.mpic-gallery')) &&
          transparent(sidebar) && !transparent(get('.mg-main')) && !get('.mg-reflection'))
        root.dataset.macMaterial = 'solid'
        await wait('opaque sidebar', () => !transparent(sidebar) && !transparent(root))
        root.dataset.macMaterial = material
      }
      get('.mg-folder').click()
      await wait('select folder without opening', () => get('.mg-folder[aria-selected=true]') && mediaTiles().length === 4 && !get('.mg-rating'))
      await wait('no trailing count divider', () => getComputedStyle(get('.mg-footer > span')).borderRightWidth === '0px')
      await wait('sidebar alignment', () => get('.mg-main').offsetLeft === 209)
      doubleClick(get('.mg-folder'))
      await wait('directory with only subfolders', () => get('.mg-title')?.textContent === '旅行' && get('.mg-folder')?.textContent === '海边' && !get('.mg-empty'))
      key('ArrowRight')
      await wait('keyboard folder selection', () => get('.mg-folder[aria-selected=true]'))
      key('Enter')
      await wait('enter nested folder', () => get('.mg-title')?.textContent === '海边' && mediaTiles()[0]?.title === '日落.jpg')
      get('[aria-label="返回上一级"]').click()
      await wait('parent folder', () => get('.mg-title')?.textContent === '旅行' && get('.mg-folder'))
      get('[aria-label="返回上一级"]').click()
      await wait('back to root', () => mediaTiles().length === 4 && !get('[aria-label="返回上一级"]'))
      doubleClick(mediaTiles()[0])
      await wait('open dropped folder image', () => current('01 灰阶'))
      if (material === 'glass') await wait('glass image controls', () => backdrop('.vw-dock')?.includes('blur('))
    }
    await wait('floating controls', () => dock().bottom < get('.vw-strip').getBoundingClientRect().top && theme() === 'dark')
    wheel(-1)
    await wait('wheel zoom', zoomed)
    swipe('down')
    await wait('three-finger zoom out', () => !zoomed())
    swipe('up')
    await wait('three-finger zoom in', zoomed)
    swipe('left')
    await wait('three-finger next when zoomed', () => current('02.png') && !zoomed())
    swipe('right')
    await wait('three-finger previous', () => current('01 灰阶'))
    for (const [type, scale] of [['gesturestart', 1], ['gesturechange', 1.5], ['gestureend', 1.5]]) {
      get('.vw-stage').dispatchEvent(Object.assign(new Event(type, {cancelable:true}), {scale, clientX:400, clientY:300}))
    }
    await wait('two-finger pinch', zoomed)
    window.dispatchEvent(new CustomEvent('mpic-scroll-start', { detail: true }))
    wheel(0, {deltaMode:0, deltaX:70})
    await pause(100)
    if (!current('01 灰阶') || !zoomed()) throw new Error('panning changed item')
    get('.vw-dock button[title^="适合窗口"]').click()
    await wait('dock fit', () => !zoomed())
    window.dispatchEvent(new CustomEvent('mpic-scroll-start', { detail: true }))
    wheel(0, {deltaMode:0, deltaX:52})
    await wait('two-finger next', () => current('02.png'))
    await pause(260)
    wheel(0, {deltaMode:0, deltaX:52})
    await pause(100)
    if (!current('02.png')) throw new Error('inertial swipe skipped an item')
    window.dispatchEvent(new CustomEvent('mpic-scroll-start', { detail: true }))
    wheel(0, {deltaMode:0, deltaX:-52})
    await wait('new swipe after momentum', () => current('01 灰阶'))
    get('.vw-dock button[title^="下一项"]').click()
    await wait('dock next', () => current('02.png'))
    get('.vw-dock button[title^="上一项"]').click()
    await wait('dock previous', () => current('01 灰阶'))
    get('button[title^="浏览设置"]').click()
    await wait('preferences', () => get('.preferences[open]'))
    swipe('left')
    wheel(-1)
    get('[aria-label="外观"] button:nth-child(2)').click()
    await wait('light theme', () => theme() === 'light' && getComputedStyle(get('.vw-root')).colorScheme === 'light')
    if (document.documentElement.dataset.macMaterial === 'glass') {
      await wait('borderless light dock', () => {
        const style = getComputedStyle(get('.vw-dock'))
        return style.borderTopWidth === '0px' && !style.boxShadow.includes('inset') && dock().height === 50
      })
    }
    get('[aria-label="外观"] button:first-child').click()
    await wait('system theme', () => get('[aria-label="外观"] button:first-child').ariaPressed === 'true' && theme() === (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
    get('[aria-label="外观"] button:nth-child(2)').click()
    get('[aria-label="鼠标滚轮"] button:last-child').click()
    await wait('wheel mode', () => get('[aria-label="鼠标滚轮"] button:last-child').ariaPressed === 'true')
    get('[aria-label="关闭设置"]').click()
    await wait('modal input isolation', () => !get('dialog[open]') && current('01 灰阶') && !zoomed() && !get('.mp-message'))
    window.dispatchEvent(new CustomEvent('mpic-scroll-start', { detail: false }))
    wheel(-1, {altKey:true})
    await wait('temporary wheel zoom', zoomed)
    wheel(1)
    await wait('wheel next', () => current('02.png'))
    wheel(-1)
    await wait('wheel previous', () => current('01 灰阶'))
    key('i',true)
    await wait('EXIF', () => get('.vw-inspector')?.textContent.includes('1/125'))
    await wait('inspector clears dock', () => dock().right < get('.vw-inspector').getBoundingClientRect().left)
    key('2',true)
    await wait('original', () => get('.vw-stage img:nth-of-type(2)')?.naturalWidth === 1200 || get('button[title^="原始像素"]')?.getAttribute('aria-pressed') === 'true')
    key('f')
    await wait('immersive', () => get('.vw-root')?.dataset.immersive === 'true')
    await wait('auto hide', () => get('.vw-root')?.dataset.idle === 'true')
    get('.vw-stage').dispatchEvent(new PointerEvent('pointermove', {bubbles:true}))
    await wait('reveal on motion', () => get('.vw-root')?.dataset.idle === 'false')
    key('Escape')
    await pause(120)
    key('ArrowRight')
    await wait('PNG', () => get('.vw-title')?.textContent.includes('02.png') && get('.vw-stage img')?.naturalWidth)
    key('ArrowRight')
    await wait('video metadata', () => get('video')?.duration > 1)
    const video = get('video')
    await wait('unobstructed controls', () => dock().top >= video.getBoundingClientRect().bottom && !get('.vw-scale'))
    if (document.documentElement.dataset.macMaterial) await wait('opaque video controls', () => backdrop('.vw-dock') === 'none')
    video.muted = true
    await video.play()
    await wait('video playback', () => video.currentTime > 0.25)
    video.currentTime = 2
    await wait('video seek', () => video.currentTime >= 2 && !video.seeking)
    key('Escape')
    await wait('grid', () => mediaTiles().length === 4)
    await wait('light gallery', () => getComputedStyle(get('.mpic-gallery')).colorScheme === 'light')
    await wait('thumbnails', () => [...document.querySelectorAll('.mg-image img')].filter(image => image.naturalWidth > 0).length === 4)
    const tile = mediaTiles()[0]
    tile.click()
    await pause(100)
    key('p')
    await wait('mark', () => tile.querySelector('.mg-mark'))
    key('z',true)
    await wait('undo', () => !tile.querySelector('.mg-mark'))
    key('e',true)
    await wait('export sheet', () => get('dialog[open]')?.textContent.includes('导出副本'))
    await wait('light export', () => getComputedStyle(get('.export-dialog')).colorScheme === 'light' && !get('.mp-message'))
    await report({status:'PASSED', results, elapsedMs: Math.round(performance.now() - started)})
  } catch (error) {
    await report({status:'FAILED',results,error:String(error),body:document.body.innerText.slice(0,240),video:get('video')?.error?.message})
  }
})()
