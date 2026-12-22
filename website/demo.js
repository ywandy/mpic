const photos = [
  ['tide', '清晨的海浪', 'Sony α6300', '35 mm　ƒ/2.8　1/4000 s　ISO 800'],
  ['canyon', '红砂岩峡谷', 'Nikon D7000', '70 mm　ƒ/10　1/60 s　ISO 100'],
  ['moraine', '群山倒映在梦莲湖上', 'Canon EOS 6D', '24 mm　ƒ/2.8　1/320 s　ISO 2000'],
  ['forest', '林间溪流', 'Canon EOS 7D Mark II', '12 mm　ƒ/9　1/160 s　ISO 1600'],
  ['lagoon', '碧湖泛舟', '碧湖泛舟', '原图无拍摄参数'],
  ['ridge', '星空下的雪山', 'Canon EOS 600D', '84 mm　ƒ/5　1/200 s　ISO 100'],
  ['valley', '云雾中的山谷', 'Nikon D800', '24 mm　ƒ/11　1/40 s　ISO 50'],
].map(([file, alt, camera, exposure]) => ({ file, alt, camera, exposure, mark: '', stars: 0 }))

const hero = document.querySelector('.hero')
const cover = hero.querySelector('.cover')
const prev = hero.querySelector('.prev')
const next = hero.querySelector('.next')
const start = hero.querySelector('.try')
const exit = hero.querySelector('.exit')
const expand = hero.querySelector('.expand')
const favorite = hero.querySelector('.favorite')
const rejected = hero.querySelector('.rejected')
let current = 2

const frames = photos.map((photo, index) => {
  const button = document.createElement('button')
  button.innerHTML = `<img alt="" src="assets/thumbs/${photo.file}.webp"><span></span>`
  button.title = photo.alt
  button.setAttribute('aria-label', photo.alt)
  button.onclick = () => select(index)
  hero.querySelector('.frames').append(button)
  return button
})

const ratings = [1, 2, 3, 4, 5].map(score => {
  const button = document.createElement('button')
  button.className = 'icon'
  button.innerHTML = '<svg aria-hidden="true"><use href="#star"/></svg>'
  button.title = `${score} 星`
  button.setAttribute('aria-label', button.title)
  button.onclick = () => rate(photos[current].stars === score ? 0 : score)
  hero.querySelector('.ratings').append(button)
  return button
})

function renderMarks() {
  const { mark, stars, alt } = photos[current]
  favorite.setAttribute('aria-pressed', mark === '收藏')
  rejected.setAttribute('aria-pressed', mark === '淘汰')
  ratings.forEach((button, i) => {
    button.setAttribute('aria-pressed', i + 1 === stars)
    button.firstElementChild.classList.toggle('filled', i < stars)
  })
  const badge = mark === '收藏' ? '♥' : mark === '淘汰' ? '×' : ''
  frames[current].querySelector('span').textContent = badge + (stars ? '★' + stars : '')
  const label = `${alt}，${mark || '未标记'}，${stars ? stars + ' 星' : '未评分'}`
  frames[current].setAttribute('aria-label', label)
  hero.querySelector('[role=status]').textContent = `第 ${current + 1} 张，共 ${photos.length} 张。${label}`
}

function select(index) {
  if (!photos[index]) return
  current = index
  const photo = photos[index]
  cover.src = `assets/${photo.file}.webp`
  cover.alt = photo.alt
  hero.querySelector('.info strong').textContent = photo.camera
  hero.querySelector('.info small').textContent = photo.exposure
  prev.disabled = index === 0
  next.disabled = index === photos.length - 1
  frames.forEach((button, i) => button.setAttribute('aria-current', i === current))
  renderMarks()
}

function mark(value) {
  photos[current].mark = value
  renderMarks()
}

function rate(stars) {
  photos[current].stars = stars
  renderMarks()
}

function setDemo(active) {
  hero.classList.toggle('in-demo', active)
  hero.querySelector('nav').hidden = active
  hero.querySelector('.intro').hidden = active
  expand.hidden = active
  exit.hidden = !active
  hero.querySelector('.demo-controls').hidden = !active
  const target = active ? exit : start
  target.focus({ preventScroll: true })
  hero.scrollIntoView({ block: 'start' })
}

start.onclick = expand.onclick = () => setDemo(true)
exit.onclick = () => setDemo(false)
document.querySelectorAll('a[href="#home"]').forEach(link => {
  link.onclick = () => { if (!exit.hidden) setDemo(false) }
})
favorite.onclick = () => mark(photos[current].mark === '收藏' ? '' : '收藏')
rejected.onclick = () => mark(photos[current].mark === '淘汰' ? '' : '淘汰')
prev.onclick = () => select(current - 1)
next.onclick = () => select(current + 1)

document.addEventListener('keydown', event => {
  if (event.metaKey || event.altKey || event.ctrlKey || event.isComposing || event.defaultPrevented) return
  if (hero.getBoundingClientRect().bottom < innerHeight / 2 || (event.target !== document.body && !hero.contains(event.target))) return
  const key = event.key.toLowerCase()
  if (key === 'arrowleft' || key === 'arrowright') {
    event.preventDefault()
    select(current + (key === 'arrowleft' ? -1 : 1))
  }
  if (event.repeat) return
  if (key === 'f') setDemo(exit.hidden)
  if (key === 'escape' && !exit.hidden) setDemo(false)
  if (key === 'p') mark('收藏')
  if (key === 'x') mark('淘汰')
  if (key === 'u') mark('')
  if (/^[0-5]$/.test(key)) rate(Number(key))
})

let touch
hero.addEventListener('touchstart', event => {
  touch = event.touches.length === 1 ? event.touches[0] : null
}, { passive: true })
hero.addEventListener('touchend', event => {
  if (!touch) return
  const dx = event.changedTouches[0].clientX - touch.clientX
  const dy = event.changedTouches[0].clientY - touch.clientY
  if (Math.abs(dx) > Math.max(50, 2 * Math.abs(dy))) select(current + (dx < 0 ? 1 : -1))
  touch = null
})

select(current)
start.hidden = hero.querySelector('.tools').hidden = false

const preview = document.querySelector('.preview')
const screenshot = preview.querySelector('img')
document.querySelectorAll('.steps details').forEach(step => {
  step.ontoggle = () => {
    if (!step.open) return
    preview.href = screenshot.src = `assets/${step.dataset.image}.jpg`
    screenshot.alt = 'Mpic 桌面截图，' + step.querySelector('summary').textContent
  }
})
