;(async () => {
  const ipc = window.__TAURI_INTERNALS__
  if (ipc.metadata.currentWindow.label === 'main') return
  const get = selector => document.querySelector(selector)
  const stage = () => get('.vw-stage')
  const high = () => stage()?.dataset.gpu === 'true'
  const ready = name => get('.vw-title strong')?.title === name && stage()?.querySelector('img')?.naturalWidth > 0
  const key = (key, type = 'keydown') => document.body.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }))
  const wheel = () => stage().dispatchEvent(new WheelEvent('wheel', {
    deltaY: -1, deltaMode: 1, clientX: 440, clientY: 350, bubbles: true, cancelable: true,
  }))
  const results = []
  const report = payload => ipc.invoke('plugin:event|emit', { event: 'smoke-result', payload })
  async function wait(label, check) {
    const until = performance.now() + 10000
    while (performance.now() < until) {
      if (document.hasFocus()) throw Error('test window gained focus')
      if (check()) { results.push(label); return }
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    throw Error(label)
  }
  try {
    await wait('preview', () => ready('01.jpg') && get('.vw-title').textContent.includes('1 / 3'))
    for (let i = 0; i < 5; i++) wheel()
    await wait('five wheel steps', () => get('.vw-scale').textContent === '2.0×')
    await wait('native texture', () => high() && stage().querySelectorAll('img').length === 1)
    await wait('transparent stage', () => [document.documentElement, get('.vw-root')].every(
      element => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'))
    get('.vw-scale').click()
    await wait('fit', () => !high() && stage().dataset.pan === 'false')
    key('z')
    await wait('cached Z', high)
    key('z', 'keyup')
    await wait('release Z', () => !high())
    key('ArrowRight')
    await wait('TIFF', () => ready('02.tiff'))
    get('button[title^="原始像素"]').click()
    await wait('100% viewport', () => stage().dataset.pan === 'true')
    key('ArrowRight')
    await wait('next', () => ready('03.jpg') && !high() && stage().dataset.pan === 'false')
    get('button[title^="原始像素"]').click()
    await wait('next texture', () => high() && ready('03.jpg'))
    await report({ status: 'PASSED', visibility: document.visibilityState, results })
  } catch (error) {
    await report({ status: 'FAIL', error: String(error), results })
  }
})()
