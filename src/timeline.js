import { $, esc, icon, icons, layerToggles, picked } from './ui.js'
import { mediaKind } from './render.js'
import { tc, clamp } from './model.js'
const strip = $('#strip'),
  scroll = $('#scroll'),
  gutter = $('#gutter'),
  head = $('#head')
export let unit = 1
let total = 1
const pos = (f) => f * unit
export function frameAt(clientX) {
  return clamp(
    Math.floor((scroll.scrollLeft + clientX - scroll.getBoundingClientRect().left) / unit),
    0,
    total - 1,
  )
}
// Timeline filmstrips come from an optional per-scene contact sheet: scene.strip names a
// 20 × 20 grid image in thumbs/ whose tiles sample the scene's frames evenly.
function filmstrip(item, width) {
  if (!item.strip || width < 88 || width > 12000) return ''
  const count = Math.ceil(width / 78)
  let result = ''
  for (let i = 0; i < count; i++) {
    const f = Math.min(399, Math.floor(((i + 0.5) / count) * 400))
    result +=
      '<i style="background-position:' +
      ((f % 20) * 100) / 19 +
      '% ' +
      (Math.floor(f / 20) * 100) / 19 +
      '%"></i>'
  }
  return '<div class="slices" style="--strip:url(/thumbs/' + encodeURIComponent(item.strip) + ')">' + result + '</div>'
}
export function timeline(index, s, selected) {
  total = index.total
  const min = scroll.clientWidth / total,
    max = Math.max(20, min)
  unit = min * (max / min) ** (+$('#zoom').value / 100)
  const step =
    [1, 2, 5, 10, 15, 30, 60, 90, 150, 300, 600, 900, 1800, 3600, 7200, 14400, 28800].find(
      (v) => pos(v) >= 66,
    ) || 57600
  const height = Math.max(...index.list.map((it) => it.s.layers.length)) * 31 + 76
  strip.style.width = pos(total) + 'px'
  strip.style.height = height + 'px'
  let ruler = '',
    clips = '',
    blocks = ''
  for (let f = 0; f < total; f += step)
    ruler += '<span style="left:' + pos(f) + 'px">' + (step < 30 ? tc(f) : tc(f).slice(0, 5)) + '</span>'
  for (const { s: item, start } of index.list) {
    const width = pos(item.n)
    clips +=
      '<div data-clip="' +
      item.id +
      '" class="clip ' +
      (s === item ? 'here' : '') +
      '" style="left:' +
      pos(start) +
      'px;width:' +
      width +
      'px;' +
      (item.thumb ? 'background-image:url(/thumbs/' + encodeURIComponent(item.thumb) + ')' : '') +
      '">' +
      filmstrip(item, width) +
      (width > 30 ? '<b>' + esc(item.id) + '</b>' : '') +
      '</div>'
    ;[...item.layers].reverse().forEach((l, i) => {
      const keys = (l.keys || [])
        .filter((k) => k.t >= l.in && k.t < l.out)
        .map((k) => '<i class="diamond" data-k="' + k.t + '" style="left:' + pos(k.t - l.in) + 'px"></i>')
        .join('')
      blocks +=
        '<div class="block ' +
        l.type +
        (selected === l.id ? ' current' : picked.has(l.id) ? ' picked' : '') +
        (l.hidden ? ' off' : '') +
        (item !== s ? ' dim' : '') +
        '" data-id="' +
        l.id +
        '" data-owner="' +
        item.id +
        '" style="top:' +
        (76 + i * 31) +
        'px;left:' +
        pos(start + l.in) +
        'px;width:' +
        pos(l.out - l.in) +
        'px"><i data-trim="in"></i>' +
        icon(icons[l.type]) +
        '<span>' +
        esc(l.name) +
        '</span>' +
        (mediaKind(l) === 'video' && l.speed !== 1 ? '<em class="speed">' + l.speed + '×</em>' : '') +
        keys +
        '<i data-trim="out" title="拖动修剪；按住 ⌥/Alt 拖动改倍速"></i></div>'
    })
  }
  strip.innerHTML =
    '<div class="sticky"><div class="ruler" style="--step:' +
    pos(step) +
    'px">' +
    ruler +
    '</div><div class="filmstrip">' +
    clips +
    '</div></div>' +
    blocks
  const row = (l) =>
    '<div data-layer="' +
    l.id +
    '" class="grow ' +
    (selected === l.id || picked.has(l.id) ? 'selected' : '') +
    '">' +
    icon(icons[l.type]) +
    '<span>' +
    esc(l.name) +
    '</span>' +
    layerToggles(l) +
    '</div>'
  gutter.innerHTML =
    '<div class="labels"><small>分 : 秒 : 帧</small><b>' +
    icon('clapperboard') +
    '片段轨道</b></div><div class="rows">' +
    [...s.layers].reverse().map(row).join('') +
    '</div>'
  $('#sceneTag').textContent = s.id + '  ' + s.name
  sync()
}
let current = 0
function sync() {
  const x = pos(current) - scroll.scrollLeft
  head.hidden = x < 0 || x >= scroll.clientWidth
  head.style.left = gutter.offsetWidth + x + 'px'
  if ($('.rows')) $('.rows').style.transform = 'translateY(-' + scroll.scrollTop + 'px)'
}
scroll.addEventListener('scroll', sync)
gutter.addEventListener(
  'wheel',
  (e) => {
    scroll.scrollTop += e.deltaY
    e.preventDefault()
  },
  { passive: false },
)
export function cursor(f, follow = true) {
  current = f
  if (follow && (pos(f) < scroll.scrollLeft || pos(f) > scroll.scrollLeft + scroll.clientWidth - 4)) center(f)
  sync()
}
export function center(f) {
  scroll.scrollLeft = pos(f) - scroll.clientWidth * 0.45
  sync()
}
export function focusTrack() {
  const b = $('.current.block')
  if (!b) return
  const y = b.offsetTop - 76
  if (y < scroll.scrollTop || y + 107 > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = y
}
