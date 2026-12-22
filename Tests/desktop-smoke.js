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
    throw new Error(label + ' · ' + (get('.mg-footer')?.innerText ?? '') + ' · marquee ' + !!get('.mg-marquee'))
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
  const pick = index => mediaTiles()[index].querySelector('[data-toggle]').click()
  const clearSelection = () => [...document.querySelectorAll('.mg-footer button')].find(button => button.textContent === '取消选择').click()
  const doubleClick = element => element.dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))
  const doubleClickTitle = element => {
    for (const type of ['mousedown','mouseup']) {
      element.dispatchEvent(new MouseEvent(type, {bubbles:true,button:0,detail:2,clientX:340,clientY:25}))
    }
  }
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
    const openTrash = () => key('Backspace',true)
    if (label !== 'main') {
      const external = await ipc.invoke('smoke_external')
      if (!external) {
        await wait('gallery viewer', () => get('.vw-title')?.textContent)
        const title = get('.vw-title').textContent
        if (title.includes('/ 50')) {
          await wait('new viewer on left', () => get('.vw-root')?.dataset.filmstrip === 'left' &&
            get('.vw-rail')?.getBoundingClientRect().left === 0)
          get('.vw-strip-toggle').click()
          await wait('strip collapsed', () => !get('.vw-strip'))
          for (let i = 0; i < 49; i++) key('ArrowRight')
          await wait('navigate while collapsed', () => get('.vw-title').textContent.includes('50 / 50') && !get('.vw-strip'))
          get('.vw-strip-toggle').click()
          await wait('last thumbnail visible', () => {
            const thumb = get('.vw-thumb[aria-current=true]')?.getBoundingClientRect()
            return thumb && thumb.top >= get('.vw-strip').getBoundingClientRect().top && thumb.bottom <= innerHeight
          })
          await emit('smoke-child', {label, batch:true})
          key('Escape')
          return
        }
        if (title.includes('/ 5')) {
          await wait('subset 1 of 5', () => title.includes('1 / 5'))
          const checks = () => document.querySelectorAll('.vw-thumb[aria-label*="已选"]').length
          await wait('viewer inherits selection', () => checks() === 5)
          get('[aria-label="取消选择当前项"]').click()
          await wait('uncheck without navigating', () => checks() === 4 && current('001.jpg'))
          openTrash()
          await wait('trash only current photo', () => get('.trash-dialog')?.textContent.includes('1 项，1 个文件') &&
            get('.trash-dialog .trash-list strong')?.textContent === '001.jpg')
          document.activeElement.click()
          await wait('dismiss viewer trash', () => !get('dialog[open]'))
          get('[aria-label="加入选择当前项"]').click()
          await wait('recheck current photo', () => checks() === 5)
          await capture('viewer.png')
          key('p')
          key('e',true)
          await wait('viewer export', () => get('.export-dialog[open]')?.textContent.includes('5 项'))
          ;[...document.querySelectorAll('.export-dialog button')].find(button => button.textContent === '取消').click()
          await wait('export dismissed', () => !get('dialog[open]'))
          const commands = []
          const handler = ipc.transformCallback(event => commands.push(event.payload))
          await ipc.invoke('plugin:event|listen', {event:'smoke-action',target:{kind:'Any'},handler})
          await emit('smoke-child', {label, subset:true, results})
          await wait('outside undo requested', () => commands.includes('undo'), 20000)
          key('z',true)
          await wait('undo outside subset stays', () => get('.mp-message')?.textContent.includes('006.jpg') && current('001.jpg'))
          await emit('smoke-child', {label, undo:true})
          await wait('snapshot ready', () => commands.includes('split'), 20000)
          for (const text of ['分开显示原件','重新配对']) {
            get('[title="文件操作"]').click()
            const action = () => [...document.querySelectorAll('.vw-menu button')].find(button => button.textContent === text)
            await wait(text, action)
            action().click()
            await wait(text + ' applied', () => !!get('.vw-strip button[aria-label*="001.jpg"] small') === (text === '重新配对'))
            await emit('smoke-child', {label, pair:text, results})
            if (text === '分开显示原件') await wait('rejoin requested', () => commands.includes('rejoin'), 20000)
          }
          return
        }
        await wait('gallery photo', () => current('01 灰阶'))
        await emit('smoke-child', { label, results })
        return
      }
      await wait('image', () => get('.vw-stage img')?.naturalWidth > 0)
      await wait('folder scan', () => get('.vw-title')?.textContent.includes('/ 4'))
      await wait('external preview starts unchecked', () => get('[aria-label="加入选择当前项"]'))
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
      await wait('settings page', () => get('.settings-page') && !get('dialog[open]'))
      const positions = '[aria-label="文件栏位置"] button'
      await wait('default bottom', () => document.querySelectorAll(positions).length === 3 &&
        get(positions + ':last-child')?.ariaPressed === 'true')
      get(positions + ':nth-child(2)').click()
      get('[aria-label="外观"] button:nth-child(2)').click()
      await wait('light theme', () => theme() === 'light')
      get('[aria-label="外观"] button:first-child').click()
      await wait('system theme', () => get('[aria-label="外观"] button:first-child').ariaPressed === 'true' && theme() === (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
      get('[aria-label="外观"] button:nth-child(2)').click()
      get('[aria-label="鼠标滚轮"] button:last-child').click()
      await wait('wheel mode', () => get('[aria-label="鼠标滚轮"] button:last-child').ariaPressed === 'true')
      get('[aria-label="返回设置前页面"]').click()
      await wait('settings page dismissed', () => !get('.settings-page') && current('01 灰阶') && !zoomed() && !get('.mp-message'))
      await wait('strip on right', () => get('.vw-root')?.dataset.filmstrip === 'right' &&
        get('.vw-strip')?.offsetWidth === 94 && get('.vw-rail').getBoundingClientRect().right === innerWidth)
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
      const handle = () => get('.vw-strip-toggle')
      await wait('strip handle', () => handle()?.getAttribute('aria-expanded') === 'true')
      const before = video.currentTime
      handle().click()
      await wait('collapse keeps playing', () => !get('.vw-strip') && get('video') === video &&
        handle()?.getAttribute('aria-expanded') === 'false' && !video.paused && video.currentTime > before)
      handle().click()
      await wait('restore current video', () => get('.vw-thumb[aria-current="true"]')?.title.includes('03.mp4'))
      video.currentTime = 2
      await wait('video seek', () => video.currentTime >= 2 && !video.seeking)
      await emit('smoke-child', {label, results, external: true})
      key('Escape')
      return
    }
    const children = []
    const handler = ipc.transformCallback(event => children.push(event.payload))
    await ipc.invoke('plugin:event|listen', {event: 'smoke-child', target:{kind:'Any'}, handler})
    await wait('main welcome', () => get('.welcome'))
    await wait('external viewer isolated', () => children.some(child => child.external) && get('.welcome'), 30000)
    get('.welcome .gear').click()
    await wait('shared strip position', () => get('[aria-label="文件栏位置"] button:nth-child(2)')?.ariaPressed === 'true')
    get('[aria-label="文件栏位置"] button:first-child').click()
    get('[aria-label="文件栏位置"]').closest('main, dialog').querySelector('header button').click()
    await wait('back to welcome', () => !get('[aria-label="文件栏位置"]') && get('.welcome'))
    window.dispatchEvent(new CustomEvent('mpic-menu', {detail:'update'}))
    await wait('smoke updates disabled', () => get('.mp-message')?.textContent.includes('更新检查已禁用'))
    get('[aria-label="关闭提示"]').click()
    results.push(...children[0].results)
    if (navigator.platform.startsWith('Mac')) {
      const root = document.documentElement
      const material = root.dataset.macMaterial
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
        const sample = document.createElement('canvas').getContext('2d')
        const sidebarAlpha = () => {
          sample.clearRect(0, 0, 1, 1)
          sample.fillStyle = getComputedStyle(sidebar).backgroundColor
          sample.fillRect(0, 0, 1, 1)
          return sample.getImageData(0, 0, 1, 1).data[3]
        }
        await wait('native sidebar exposed', () => {
          const alpha = sidebarAlpha()
          return transparent(root) && transparent(get('.mpic-gallery')) && alpha > 0 && alpha < 255 &&
            !transparent(get('.mg-main')) && !get('.mg-reflection')
        })
        root.dataset.macMaterial = 'solid'
        await wait('opaque sidebar', () => sidebarAlpha() === 255 && !transparent(root))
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
      pick(1)
      await wait('second tile checked', () => mediaTiles()[1].ariaSelected === 'true')
      mediaTiles()[0].click()
      await wait('first child', () => children.length === 2)
      await wait('preview keeps selection', () => mediaTiles()[1].ariaSelected === 'true')
      mediaTiles()[0].click()
      await wait('duplicate opens new child', () => children.length === 3 && children[1].label !== children[2].label)
    }
    await wait('grid', () => mediaTiles().length === 4)
    await wait('light gallery', () => getComputedStyle(get('.mpic-gallery')).colorScheme === 'light')
    await wait('thumbnails', () => [...document.querySelectorAll('.mg-image img')].filter(image => image.naturalWidth > 0).length === 4)
    const tile = mediaTiles()[0]
    key('Escape')
    await wait('escape clears gallery selection', () => !get('.mg-tile[aria-selected=true]'))
    pick(0)
    await wait('checked for marking', () => tile.ariaSelected === 'true')
    key('p')
    await wait('mark', () => tile.querySelector('.mg-mark'))
    key('z',true)
    await wait('undo', () => !tile.querySelector('.mg-mark'))
    key('e',true)
    await wait('export sheet', () => get('dialog[open]')?.textContent.includes('导出副本'))
    await wait('light export', () => getComputedStyle(get('.export-dialog')).colorScheme === 'light' && !get('.mp-message'))
    ;[...document.querySelectorAll('.export-dialog button')].find(button => button.textContent === '取消').click()
    await fixture('folder')
    await wait('cross-folder raw', () => mediaTiles()[0]?.getAttribute('aria-label')?.includes('001.raw') && !get('.mg-folder'))
    document.documentElement.dataset.macMaterial = 'solid'
    const viewport = get('.mg-viewport')
    const drag = (type, x, y, extra={}) => {
      const bounds = viewport.getBoundingClientRect()
      viewport.dispatchEvent(new PointerEvent(type, {bubbles:true, pointerId:11, button:0,
        clientX:bounds.left+x, clientY:bounds.top+y, ...extra}))
    }
    const selected = () => document.querySelectorAll('.mg-tile[aria-selected=true]').length
    if (navigator.platform.startsWith('Mac')) await ipc.invoke('show_gallery')
    for (const mode of ['网格','瀑布流']) {
      get('[title="'+ mode +'"]').click()
      await pause(600)
      const first = mediaTiles()[0].getBoundingClientRect()
      const columns = [...mediaTiles()].filter(tile => tile.getBoundingClientRect().top === first.top).length
      const third = mediaTiles()[2].getBoundingClientRect()
      const second = mediaTiles()[columns].getBoundingClientRect()
      const x = third.left - viewport.getBoundingClientRect().left + 10
      const y = second.top - viewport.getBoundingClientRect().top + 10
      drag('pointerdown', 4, 4)
      drag('pointermove', x, y)
      await wait(mode+' six hits', () => selected() === 6 && get('.mg-marquee'))
      drag('pointerup', x, y)
      await wait(mode+' six committed', () => selected() === 6 && !get('.mg-marquee'))
      if (mode === '网格') await capture('gallery.png')
      drag('pointerdown', 4, 4)
      drag('pointermove', x, 60)
      await wait(mode+' shrink', () => selected() === 3)
      key('Escape')
      await wait(mode+' escape', () => selected() === 6 && !get('.mg-marquee'))
      clearSelection()
      pick(columns)
      pick(columns+1)
      await wait(mode+' initial two', () => selected() === 2)
      drag('pointerdown', 4, 4, mode === '网格' ? {metaKey:true} : {shiftKey:true})
      drag('pointermove', x, 60)
      drag('pointerup', x, 60)
      await wait(mode+' append three', () => selected() === 5)
      drag('pointerdown', 4, 4)
      drag('pointerup', 4, 4)
      viewport.click()
      await pause(50)
      await wait(mode+' blank keeps selection', () => selected() === 5)
      clearSelection()
      await wait(mode+' clear explicitly', () => selected() === 0)
      drag('pointerdown',4,4)
      drag('pointermove',x,viewport.clientHeight - 1)
      await wait(mode+' scroll', () => viewport.scrollTop > 350)
      key('Escape')
      viewport.scrollTop = 0
      await pause(200)
    }
    pick(0)
    pick(1)
    pick(2)
    await wait('three selected', () => selected() === 3)
    openTrash()
    await wait('safe default', () => get('.trash-dialog')?.textContent.includes('3 项，3 个文件') && document.activeElement?.textContent === '取消')
    await capture('manifest.png')
    get('.trash-dialog input').click()
    await wait('five files', () => get('.trash-dialog').textContent.includes('3 项，5 个文件'))
    get('.trash-dialog').dispatchEvent(new Event('cancel', {cancelable:true}))
    await wait('cancel', () => !get('dialog[open]'))
    openTrash()
    await wait('option reset', () => get('.trash-dialog input')?.checked === false)
    document.activeElement.click()
    await wait('cancel focus', () => !get('dialog[open]'))
    pick(3)
    pick(4)
    await wait('five selected', () => selected() === 5)
    key('Enter')
    await wait('one subset window', () => children.filter(child => child.subset).length === 1)
    results.push(...children.find(child => child.subset).results)
    await wait('mark synced from viewer', () => mediaTiles()[0].querySelector('.mg-mark'))
    await fixture('batch')
    await wait('external 50 one window', () => children.filter(child => child.batch).length === 1 && selected() === 5)
    clearSelection()
    pick(5)
    await wait('outside subset selection', () => selected() === 1)
    key('x')
    await wait('outside marked', () => mediaTiles()[5].querySelector('.mg-mark'))
    await emit('smoke-action','undo')
    await wait('undo active viewer only', () => children.some(child => child.undo) &&
      !mediaTiles()[5].querySelector('.mg-mark') && mediaTiles()[5].ariaSelected === 'true')
    key('Escape')
    pick(0)
    await pause(120)
    openTrash()
    await wait('freeze a pair', () => get('.trash-dialog input') && get('.trash-dialog').textContent.includes('001.raw'))
    get('.trash-dialog input').click()
    await emit('smoke-action','split')
    await wait('split keeps jpg', () => children.some(child => child.pair === '分开显示原件') &&
      !mediaTiles()[0].getAttribute('aria-label').includes('001.raw') && mediaTiles()[0].title === '001.jpg')
    await emit('smoke-action','rejoin')
    await wait('rejoin keeps manifest', () => children.some(child => child.pair === '重新配对') &&
      mediaTiles()[0].getAttribute('aria-label').includes('001.raw') && get('.trash-dialog input').checked)
    get('.trash-confirm').click()
    await wait('changed pair skipped', () => get('.trash-dialog')?.textContent.includes('配对已变化') &&
      get('.trash-dialog').textContent.includes('已跳过 2 个'))
    await report({status:'PASSED', results, elapsedMs: Math.round(performance.now() - started)})
  } catch (error) {
    await report({status:'FAILED',results,error:String(error),body:document.body.innerText.slice(0,240),video:get('video')?.error?.message})
  }
})()
