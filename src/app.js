import {
  W,
  H,
  clamp,
  uid,
  tc,
  active,
  at,
  transform,
  transformKeys,
  change,
  setKey,
  cutLayer,
  indexScenes,
  validate,
  parseTime,
  splitLayer,
  diffProjects,
  setSpeed,
  stretchLayer,
  setSceneSpeed,
} from './model.js'
import { Preview, mediaURL, mediaKind } from './render.js'
import { loadComponents, component } from './components.js'
import { $, btn, icon, icons, names, esc, decorate, library, inspector, picked, prefs } from './ui.js'
import * as tl from './timeline.js'
decorate()
const modal = $('#modal'),
  list = $('#list'),
  query = $('#query'),
  box = $('#box'),
  screen = $('#screen')
let toastTimer
function toast(text, ms = 2600) {
  $('#toast').textContent = text
  $('#toast').classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), ms)
}
async function request(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'X-Studio': 'vvs' }, body } : undefined)
  const result = await r.json()
  if (!r.ok) throw Error(result.error || '读取失败')
  return result
}
let { project, revision, folder } = await request('/api/project')
validate(project)
let { marks } = await request('/api/marks')
await loadComponents(project)
// Code layers may appear through an agent edit, undo or a restored version: load what is missing.
function ensureComponents(reload = false) {
  loadComponents(project, reload).then(() => {
    draw()
    props()
  })
}
// Canvas does not repaint automatically when a font finishes loading.
await document.fonts.load('600 60px "Source Sans 3"').catch(() => toast('封面字体加载失败，预览使用备用字体'))
let index = indexScenes(project),
  frame = 0,
  scene,
  local,
  entry,
  selected = '',
  tab = 'scenes',
  comparing = false,
  playing = false
let replacing = false,
  dirty = false,
  saving = false,
  playStart = 0,
  playFrame = 0,
  raf,
  dragging = false
const folded = new Set(),
  undo = [],
  redo = [],
  preview = new Preview($('#canvas'), toast)
const layer = () => scene.layers.find((l) => l.id === selected)
const rate = () => +$('#rate').value
const button = (action) => $('[data-do="' + action + '"]')
const loc = (f) => index.list.find((o) => o.end > f) || index.list.at(-1)
const snapshot = () => ({ data: JSON.stringify(project), frame, selected })
// Optional reference cut (project.reference) shown by the V comparison; scene.ref is its frame offset.
const sourceRef = () => ({
  type: 'video',
  file: project.reference,
  offset: scene.ref ?? 0,
  in: 0,
  out: scene.n,
  speed: 1,
  x: 0,
  y: 0,
  w: W,
  h: H,
  angle: 0,
  opacity: 1,
})
function status() {
  $('#status').innerHTML =
    icon(dirty ? 'circle-dot' : 'check-check') + (saving ? '正在保存' : dirty ? '未保存' : '已保存')
  $('#status').classList.toggle('dirty', dirty)
  $('#projectTitle').textContent = project.name + ' 工程'
  button('compare').hidden = !project.reference
  button('undo').disabled = !undo.length
  button('redo').disabled = !redo.length
}
function remember() {
  undo.push(snapshot())
  if (undo.length > 90) undo.shift()
  redo.length = 0
  dirty = true
  status()
}
function history(from, to) {
  if (!from.length) return
  to.push(snapshot())
  const item = from.pop()
  project = JSON.parse(item.data)
  selected = item.selected
  frame = item.frame
  dirty = true
  refresh(true)
  ensureComponents()
}
// Names the next history entry, e.g. "恢复到 3fa2c1d"; plain saves are "编辑器保存".
let saveLabel = null
async function save() {
  if (saving) return
  validate(project)
  const data = JSON.stringify(project)
  saving = true
  status()
  try {
    const result = await request('/api/save', JSON.stringify({ project, revision, label: saveLabel }))
    saveLabel = null
    revision = result.revision
    dirty = data !== JSON.stringify(project)
    toast('已写入 ' + folder + '/project.json')
  } finally {
    saving = false
    status()
    if (disk !== revision) syncFromDisk()
  }
}
// Live sync: the server announces every change to project.json. When an agent edits the file,
// a clean editor reloads in place; one with unsaved edits asks which version to keep.
let disk = revision,
  incoming = null
async function syncFromDisk() {
  if (saving || disk === revision) return
  let data
  try {
    data = await request('/api/project')
    validate(data.project)
  } catch (e) {
    // An agent may be halfway through writing; the next announcement will retry.
    return toast('磁盘上的工程暂时无法载入：' + e.message, 6000)
  }
  if (data.revision === revision) return
  if (!dirty) return applyDisk(data)
  incoming = data
  showDialog(
    '工程在编辑器外被修改',
    '<div class="dlgbody"><p>project.json 已被其他程序（例如 agent）修改，而这里还有未保存的修改。</p>' +
      '<button class="primary wide" data-do="syncLoad">载入磁盘版本，放弃这里未保存的修改</button>' +
      '<button class="secondary wide" data-do="syncKeep">保留这里的修改，下次保存时覆盖磁盘版本</button>' +
      '<p class="hint">覆盖前的磁盘版本会自动存入 backups/。</p></div>',
  )
}
function applyDisk(data) {
  // Keep the pre-sync state on the undo stack so an agent's edit can be undone like any other.
  undo.push(snapshot())
  redo.length = 0
  project = data.project
  revision = data.revision
  dirty = false
  refresh()
  ensureComponents()
  toast('已载入外部修改，⌘Z 可撤销')
}
const events = new EventSource('/api/events')
events.addEventListener('project', (e) => {
  disk = JSON.parse(e.data).revision
  syncFromDisk()
})
// Component files changed on disk: reload them and redraw, like hot reload in a code editor.
events.addEventListener('components', () => ensureComponents(true))
events.addEventListener('history', () => tab === 'history' && renderHistory())
// Agents resolve marks by editing or clearing .studio/marks.json.
events.addEventListener('marks', async () => {
  const next = (await request('/api/marks').catch(() => ({ marks }))).marks
  if (JSON.stringify(next) === JSON.stringify(marks)) return
  marks = next
  drawMarks()
  shareContext()
})
// Share what the person is looking at with agents through .studio/context.json.
let contextTimer
function shareContext() {
  if (playing || contextTimer) return
  contextTimer = setTimeout(() => {
    contextTimer = null
    const l = layer()
    const p = l && at(l, local)
    const context = {
      updatedAt: new Date().toISOString(),
      project: project.name,
      dirty,
      scene: { id: scene.id, name: scene.name, chapter: scene.chapter, frames: scene.n },
      frame: { local, global: frame, timecode: tc(frame) },
      selection: l
        ? {
            id: l.id,
            name: l.name,
            type: l.type,
            in: l.in,
            out: l.out,
            ...Object.fromEntries(transformKeys.map((k) => [k, Math.round(p[k] * 100) / 100])),
            keyframes: l.keys?.length || 0,
            ...(l.file && { file: l.file }),
            ...(l.type === 'text' && { text: l.text.slice(0, 300) }),
          }
        : null,
      visibleLayers: scene.layers.filter((o) => active(o, local)).map((o) => ({ id: o.id, name: o.name, type: o.type })),
      marks: marks.map(describeMark),
      alsoSelected: scene.layers.filter((o) => picked.has(o.id)).map((o) => ({ id: o.id, name: o.name, type: o.type })),
    }
    fetch('/api/context', { method: 'POST', headers: { 'X-Studio': 'vvs' }, body: JSON.stringify(context) }).catch(
      () => {},
    )
  }, 250)
}
window.onbeforeunload = (e) => {
  if (dirty || saving || exportJob) {
    e.preventDefault()
    e.returnValue = true
  }
}
function draw() {
  preview.update(comparing ? [sourceRef()] : scene.layers, local, project.library, playing, rate())
  if (playing && !comparing && entry.end - frame <= 24 * rate()) {
    const next = index.list[index.list.indexOf(entry) + 1]
    if (next) preview.prepare(scene, next.s, project.library)
  }
}
preview.redraw = () => {
  if (!playing) draw()
}
function selection() {
  shareContext()
  $('#picks').innerHTML = comparing || playing
    ? ''
    : scene.layers
        .filter((o) => picked.has(o.id) && active(o, local))
        .map((o) => {
          const p = at(o, local)
          return (
            '<div class="pickbox" style="left:' + (p.x / W) * 100 + '%;top:' + (p.y / H) * 100 + '%;width:' +
            (p.w / W) * 100 + '%;height:' + (p.h / H) * 100 + '%;transform:rotate(' + p.angle + 'deg)"></div>'
          )
        })
        .join('')
  const l = layer()
  box.hidden = !!(!l || !active(l, local) || comparing || playing || l.locked)
  if (box.hidden) return
  const p = at(l, local)
  Object.assign(box.style, {
    left: (p.x / W) * 100 + '%',
    top: (p.y / H) * 100 + '%',
    width: (p.w / W) * 100 + '%',
    height: (p.h / H) * 100 + '%',
    transform: 'rotate(' + p.angle + 'deg)',
  })
}
function updateList(reveal = false) {
  $('#search').hidden = tab === 'history'
  if (tab === 'history') return renderHistory()
  const y = list.scrollTop
  library(project, scene, selected, tab, query.value, folded)
  list.scrollTop = y
  if (reveal) $('#list .selected')?.scrollIntoView({ block: 'nearest' })
}
function props() {
  inspector(scene, layer(), local, project, entry.start, index.list.indexOf(entry), index.list.length)
  if (picked.size)
    $('#inspector .inshead').insertAdjacentHTML(
      'afterend',
      '<div class="multi">另外选中了 ' + picked.size + ' 个图层：拖动可整体移动，Delete 删除，⌘D 复制。下面显示的是主选图层。</div>',
    )
  button('key').disabled = !layer() || layer().locked || !active(layer(), local)
  button('split').disabled = local === 0
  button('delete').disabled = !!layer()?.locked
}
function time() {
  drawMarks()
  button('split').disabled = local === 0
  $('#clock').textContent = tc(frame)
  $('#duration').textContent = '/ ' + tc(index.total)
  tl.cursor(frame, !dragging)
  shareContext()
}
function locate() {
  frame = clamp(Math.round(frame), 0, index.total - 1)
  entry = loc(frame)
  scene = entry.s
  local = frame - entry.start
}
function refresh(reveal = false) {
  index = indexScenes(project)
  locate()
  if (!layer()) selected = ''
  if (reveal) folded.delete(scene.chapter)
  updateList(reveal)
  props()
  tl.timeline(index, scene, selected)
  time()
  selection()
  draw()
  status()
  if (reveal) {
    tl.center(frame)
    tl.focusTrack()
  }
}
function seek(f, reveal = false) {
  const prev = scene
  frame = f
  locate()
  if (prev !== scene) {
    selected = ''
    picked.clear()
    replacing = false
    folded.delete(scene.chapter)
    $('#inspector').scrollTop = 0
    $('#scroll').scrollTop = 0
    updateList(true)
    props()
    tl.timeline(index, scene, selected)
  } else if (!playing && !dragging) props()
  time()
  draw()
  selection()
  if (reveal) tl.center(frame)
}
function jumpTo(s, mid = false) {
  compare(false)
  selected = ''
  replacing = false
  frame = index.list.find((o) => o.s === s).start + (mid ? Math.floor(s.n / 2) : 0)
  $('#inspector').scrollTop = 0
  $('#scroll').scrollTop = 0
  refresh(true)
}
// Multi-selection: `selected` is the primary layer (inspector, handles); `picked` holds the others.
const selectedLayers = () => scene.layers.filter((l) => l.id === selected || picked.has(l.id))
function togglePick(id) {
  if (id === selected) {
    selected = [...picked].pop() || ''
    picked.delete(selected)
  } else if (picked.has(id)) picked.delete(id)
  else {
    if (selected) picked.add(selected)
    selected = id
  }
  select(selected, false, true)
}
// Make a member of the group primary without dropping the others.
function promote(id) {
  if (id === selected) return
  picked.delete(id)
  if (selected) picked.add(selected)
  select(id, false, true)
}
function select(id, go = false, keep = false) {
  if (!keep) picked.clear()
  compare(false)
  if (id !== selected) {
    $('#inspector').scrollTop = 0
    replacing = false
  }
  selected = id
  const l = layer()
  if (go && l && (local < l.in || local >= l.out)) {
    frame = entry.start + Math.floor((l.in + l.out - 1) / 2)
    locate()
  }
  updateList()
  props()
  tl.timeline(index, scene, selected)
  tl.focusTrack()
  time()
  selection()
  draw()
}
// Version history: every version of project.json, from the editor or an agent, kept in git.
const when = (ms) => {
  const d = new Date(ms),
    p2 = (n) => String(n).padStart(2, '0')
  const clock = p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds())
  return d.toDateString() === new Date().toDateString() ? clock : d.getMonth() + 1 + '-' + d.getDate() + ' ' + clock
}
async function renderHistory() {
  const { available, entries = [] } = await request('/api/history').catch(() => ({ available: true }))
  if (tab !== 'history') return
  const kind = (m) => (m.startsWith('agent') || m === '外部修改' ? 'bot' : m.startsWith('恢复') ? 'history' : m === '打开工程' ? 'folder-open' : 'save')
  list.innerHTML = !available
    ? '<p class="empty">没有找到 git，版本历史不可用。</p>'
    : !entries.length
      ? '<p class="empty">还没有版本记录。</p>'
      : '<div class="listhead">版本历史<span>' + entries.length + ' 个版本</span></div>' +
        entries
          .map(
            (e, i) =>
              '<button class="version" data-do="viewVersion" data-rev="' + e.rev + '">' + icon(kind(e.message)) +
              '<div><b>' + esc(e.message) + '</b><small>' + when(e.time) + ' · ' + e.rev + (i === 0 ? ' · 最新' : '') +
              '</small></div></button>',
          )
          .join('')
}
let viewing = null
async function viewVersion(rev) {
  const { project: old } = await request('/api/history/' + rev)
  viewing = { rev, project: old }
  const changes = diffProjects(project, old)
  showDialog(
    '版本 ' + rev,
    '<div class="dlgbody"><p>' +
      (changes.length ? '恢复到这个版本，会有以下变化：' : '这个版本和当前工程相同。') +
      '</p>' +
      (changes.length
        ? '<ul class="changes">' +
          changes.slice(0, 200).map((c) => '<li>' + esc(c) + '</li>').join('') +
          (changes.length > 200 ? '<li>……共 ' + changes.length + ' 处</li>' : '') +
          '</ul><button class="primary wide" data-do="restoreVersion">恢复到此版本</button><p class="hint">恢复后会立即保存为一个新版本，⌘Z 或在历史里都能再回来。</p>'
        : '') +
      '</div>',
  )
}
async function restoreVersion() {
  if (!viewing) return
  validate(viewing.project)
  remember()
  project = viewing.project
  saveLabel = '恢复到 ' + viewing.rev
  modal.close()
  refresh(true)
  ensureComponents()
  await save()
  toast('已恢复到版本 ' + viewing.rev)
  viewing = null
}
function switchTab(name) {
  tab = name
  query.value = ''
  list.scrollTop = 0
  if (name !== 'media') replacing = false
  updateList(true)
}
function compare(value) {
  if (value && !project.reference) return toast('工程未设置 reference 原片，无法对照')
  comparing = value
  $('#comparing').hidden = !value
  button('compare').classList.toggle('active', value)
  if (scene) {
    draw()
    selection()
  }
}
function pause() {
  if (!playing) return
  playing = false
  cancelAnimationFrame(raf)
  preview.stop()
  button('play').innerHTML = icon('play')
  draw()
  selection()
  props()
  shareContext()
}
function tick(now) {
  if (!playing) return
  const f = playFrame + Math.floor((now - playStart) * 0.03 * rate())
  if (f >= index.total) {
    pause()
    seek(index.total - 1)
    return
  }
  if (frame !== f) seek(f)
  else draw()
  raf = requestAnimationFrame(tick)
}
function play() {
  if (playing) return pause()
  if (frame >= index.total - 1) seek(0)
  playStart = performance.now()
  playFrame = frame
  playing = true
  button('play').innerHTML = icon('pause')
  selection()
  raf = requestAnimationFrame(tick)
}
$('#rate').onchange = () => {
  playStart = performance.now()
  playFrame = frame
  preview.stop()
}
// Add a layer at the current frame. Media may be placed by a drop: `at` centres it on a canvas
// point, `fill` fits it to the frame, and video then runs for its own length.
function add(type, a, { at: spot, fill } = {}) {
  const defaults = {
    text: {
      w: 850,
      h: 124,
      text: '双击编辑文字',
      size: 76,
      font: 'Arial',
      weight: 600,
      align: 'center',
      stroke: 5,
      strokeColor: '#10171d',
      color: '#ffffff',
    },
    rect: { w: 420, h: 230, line: 7, color: '#27b9ff' },
    ellipse: { w: 250, h: 250, line: 7, color: '#27b9ff' },
    arrow: { w: 330, h: 52, line: 12, color: '#27b9ff', angle: -30 },
  }
  let values = defaults[type]
  if (a) {
    const scale = fill ? Math.min(W / a.w, H / a.h) : Math.min(680 / a.w, 500 / a.h)
    values = {
      file: a.file,
      w: Math.round(a.w * scale),
      h: Math.round(a.h * scale),
      name: a.file.split('/').at(-1),
      ...(type === 'video' ? { offset: 0, speed: 1 } : {}),
    }
  }
  const l = {
    id: uid(),
    type,
    name: names[type] + ' ' + (scene.layers.length + 1),
    x: Math.round((W - values.w) / 2),
    y: Math.round((H - values.h) / 2),
    angle: 0,
    opacity: 1,
    in: local,
    out: scene.n,
    ...values,
  }
  if (spot) {
    l.x = Math.round(clamp(spot[0] - l.w / 2, -l.w / 2, W - l.w / 2))
    l.y = Math.round(clamp(spot[1] - l.h / 2, -l.h / 2, H - l.h / 2))
  }
  if (a?.type === 'video') l.out = Math.min(scene.n, local + a.frames)
  remember()
  scene.layers.push(l)
  select(l.id)
  if (type === 'text') {
    $('textarea').focus()
    $('textarea').select()
  }
}
function keyframe() {
  const l = layer()
  if (!l || l.locked || !active(l, local)) return
  remember()
  if (l.keys?.some((k) => k.t === local)) {
    const val = transform(at(l, local))
    l.keys = l.keys.filter((k) => k.t !== local)
    if (!l.keys.length) Object.assign(l, val)
  } else setKey(l, local, {})
  refresh()
}
function newID() {
  let i = 1
  while (project.scenes.some((s) => s.id === 'X' + String(i).padStart(2, '0'))) i++
  return 'X' + String(i).padStart(2, '0')
}
function copyScene() {
  const s = structuredClone(scene)
  s.id = newID()
  s.name += ' 副本'
  s.layers.forEach((l) => (l.id = uid()))
  return s
}
// Marks: points or boxes the person drops on a frame to show an agent "here". They live in
// .studio/marks.json, outside the project, and are drawn over the canvas, never exported.
let marking = false
const markNumber = (m) => +m.id.slice(1)
function describeMark(m) {
  const o = index.list.find((it) => it.s.id === m.scene)
  return {
    ...m,
    ...(o && { global: o.start + m.frame, timecode: tc(o.start + m.frame) }),
    kind: m.w != null ? 'box' : 'point',
  }
}
function saveMarks() {
  fetch('/api/marks', { method: 'POST', headers: { 'X-Studio': 'vvs' }, body: JSON.stringify({ marks }) }).catch(
    () => toast('标记保存失败'),
  )
  drawMarks()
  shareContext()
}
function drawMarks() {
  const pct = (v, total) => (v / total) * 100 + '%'
  button('clearMarks').hidden = !marks.length
  button('mark').querySelector('span').textContent = marks.length ? '标记 ' + marks.length : '标记'
  $('#marks').innerHTML = marks
    .filter((m) => m.scene === scene.id)
    .map((m) => {
      const box = m.w != null
      const style = box
        ? 'left:' + pct(m.x, W) + ';top:' + pct(m.y, H) + ';width:' + pct(m.w, W) + ';height:' + pct(m.h, H)
        : 'left:' + pct(m.x, W) + ';top:' + pct(m.y, H)
      return (
        '<div class="mark ' + (box ? 'box' : 'pin') + (m.frame === local ? ' exact' : '') + '" style="' + style + '">' +
        '<b data-do="gomark" data-for="' + m.id + '" title="跳到标记所在帧（第 ' + m.frame + ' 帧）">' + markNumber(m) + '</b>' +
        (m.note ? '<span>' + esc(m.note) + '</span>' : '') +
        '<button data-do="unmark" data-for="' + m.id + '" title="删除标记">×</button></div>'
      )
    })
    .join('')
}
function setMarking(value) {
  marking = value
  button('mark').classList.toggle('active', value)
  screen.classList.toggle('marking', value)
  if (value) {
    compare(false)
    select('')
    toast('在画面上点击放置标记，拖动可框选区域。Esc 退出')
  }
}
function startMark(e) {
  pause()
  const clampPoint = ([x, y]) => [clamp(Math.round(x), 0, W), clamp(Math.round(y), 0, H)]
  const [x0, y0] = clampPoint(point(e))
  let box = null
  const ghost = document.createElement('div')
  ghost.className = 'mark box ghost'
  gesture(
    e,
    (ev) => {
      const [x1, y1] = clampPoint(point(ev))
      if (Math.abs(x1 - x0) < 12 && Math.abs(y1 - y0) < 12) return
      box = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
      Object.assign(ghost.style, {
        left: (box.x / W) * 100 + '%',
        top: (box.y / H) * 100 + '%',
        width: (box.w / W) * 100 + '%',
        height: (box.h / H) * 100 + '%',
      })
      if (!ghost.isConnected) $('#marks').append(ghost)
    },
    () => {
      ghost.remove()
      const id = 'm' + (Math.max(0, ...marks.map(markNumber)) + 1)
      const m = { id, scene: scene.id, frame: local, ...(box || { x: x0, y: y0 }), note: '', createdAt: new Date().toISOString() }
      marks.push(m)
      saveMarks()
      askNote(m)
    },
  )
}
// An optional one-line note, typed right where the mark was dropped.
function askNote(m) {
  const input = document.createElement('input')
  input.className = 'marknote'
  input.placeholder = '备注（可选），回车确定'
  input.style.left = (m.x / W) * 100 + '%'
  input.style.top = ((m.y + (m.h || 0)) / H) * 100 + '%'
  $('#marks').append(input)
  input.focus()
  let done = false
  const finish = (keep) => {
    if (done) return
    done = true
    if (keep && input.value.trim()) {
      m.note = input.value.trim().slice(0, 300)
      saveMarks()
    }
    input.remove()
    drawMarks()
  }
  input.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') finish(true)
    if (e.key === 'Escape') finish(false)
  }
  input.onblur = () => finish(true)
  input.onpointerdown = (e) => e.stopPropagation()
}
// Split at a typed time. The target is the selected layer when there is one, otherwise the scene.
function splitDialog() {
  pause()
  const l = layer()
  const canLayer = l && !l.locked
  showDialog(
    '拆分',
    '<div class="dlgbody"><p>拆分位置</p><input id="splitAt" autocomplete="off" spellcheck="false" value="' +
      tc(frame) +
      '" /><p class="hint" id="splitHint"></p><p>拆分对象</p><div class="choice">' +
      '<label><input type="radio" name="splitTarget" value="layer"' +
      (canLayer ? ' checked' : ' disabled') +
      ' />选中图层' +
      (canLayer ? ' · ' + esc(l.name) : '（未选中）') +
      '</label><label><input type="radio" name="splitTarget" value="scene"' +
      (canLayer ? '' : ' checked') +
      ' />整个片段</label></div><button class="primary wide" data-do="doSplit">拆分</button></div>',
  )
  const input = $('#splitAt')
  const update = () => {
    const plan = splitPlan()
    $('#splitHint').textContent = plan.error || plan.label
    $('#splitHint').classList.toggle('error', !!plan.error)
    $('[data-do=doSplit]').disabled = !!plan.error
  }
  input.oninput = update
  for (const r of modal.querySelectorAll('[name=splitTarget]')) r.onchange = update
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      run('doSplit')
    }
  }
  update()
  input.focus()
  input.select()
}
function splitPlan() {
  const f = parseTime($('#splitAt').value, frame)
  if (!isFinite(f) || f < 0 || f >= index.total) return { error: '无法识别的时间，示例：00:10:00、10s、300f、+15f' }
  const target = modal.querySelector('[name=splitTarget]:checked').value
  const o = loc(f),
    t = f - o.start
  const where = tc(f) + ' → 片段 ' + o.s.id + ' 第 ' + t + ' 帧'
  if (target === 'scene')
    return t === 0 ? { error: where + '，正好是片段开头，无需拆分' } : { f, target, label: where }
  const l = layer()
  if (o.s !== scene) return { error: where + '，不在选中图层所在的片段 ' + scene.id + ' 内' }
  if (!(t > l.in && t < l.out)) return { error: where + '，不在图层的 ' + l.in + '–' + l.out + ' 帧之间' }
  return { f, target, label: where + '，图层分为 ' + (t - l.in) + ' 帧 + ' + (l.out - t) + ' 帧' }
}
function doSplit() {
  const plan = splitPlan()
  if (plan.error) return toast(plan.error)
  modal.close()
  seek(plan.f)
  if (plan.target === 'scene') return split()
  const l = layer()
  const [a, b] = splitLayer(l, local)
  remember()
  scene.layers.splice(scene.layers.indexOf(l), 1, a, b)
  selected = b.id
  refresh()
  toast('已在 ' + tc(frame) + ' 拆分图层')
}
function split() {
  if (!local) return
  remember()
  const s = copyScene()
  if (s.ref != null) s.ref += local
  s.name = scene.name + ' · 后段'
  s.n -= local
  s.layers = s.layers.map((l) => cutLayer(l, local, scene.n)).filter(Boolean)
  scene.layers = scene.layers.map((l) => cutLayer(l, 0, local)).filter(Boolean)
  scene.n = local
  project.scenes.splice(project.scenes.indexOf(scene) + 1, 0, s)
  selected = ''
  refresh(true)
}
function resizeScene(n) {
  const old = scene.n
  if (n < old && scene.layers.some((l) => l.in >= n) && !confirm('缩短片段会移除范围外的图层，继续吗？'))
    return
  scene.layers = scene.layers.filter((l) => l.in < n)
  for (const l of scene.layers) {
    if (l.out === old || l.out > n) l.out = n
    if (l.keys) l.keys = l.keys.filter((k) => k.t < n)
  }
  scene.n = n
  frame = entry.start + Math.min(n - 1, local)
}
function changeProp(input) {
  const k = input.dataset.prop,
    l = layer()
  if (!k || input.disabled || (input.type === 'number' && input.value === '')) return
  let v = input.type === 'number' ? clamp(+input.value, +input.min, +input.max) : input.value
  if (input.step === '1') v = Math.round(v)
  if (!l) {
    if (k === 'sceneName') scene.name = v
    else if (k === 'duration') resizeScene(v)
    else if (k === 'sceneSpeed') applySceneSpeed(v)
  } else if (k === 'opacity') change(l, local, { opacity: v / 100 })
  else if (k === 'speed') return applySpeed(l, v, false)
  else if (k.startsWith('param:')) {
    const name = k.slice(6),
      type = component(l.src)?.mod?.params?.[name]?.type
    l.props ??= {}
    l.props[name] =
      type === 'number'
        ? +v
        : type === 'boolean'
          ? v === 'true'
          : type === 'numbers'
            ? String(v).split(/[,，\s]+/).filter(Boolean).map(Number).filter(Number.isFinite)
            : v
  }
  else if (transformKeys.includes(k)) change(l, local, { [k]: v })
  else if (/^stop\d+$/.test(k)) l.gradient[Number(k.slice(4))][1] = v
  else if (/^c[0-3]$/.test(k)) {
    const a = project.library.find((a) => a.file === l.file)
    l.crop ??= [0, 0, a.w, a.h]
    l.crop[+k[1]] = v
    l.crop[2] = Math.min(l.crop[2], a.w - l.crop[0])
    l.crop[3] = Math.min(l.crop[3], a.h - l.crop[1])
  } else {
    if (k === 'fadeIn' || k === 'in') delete l.fadeStart
    if (k === 'fadeOut' || k === 'out') delete l.fadeEnd
    if (k === 'weight') v = +v
    if (k === 'fill') v = v === 'true'
    if ((k === 'size' || k === 'lineHeight') && !l.keys?.length) {
      const lines = l.text.split('\n').length
      const size = k === 'size' ? v : l.size
      const lineHeight = lines === 1 && l.align !== 'justify' ? 1.2 : k === 'lineHeight' ? v : l.lineHeight ?? 1.2
      const h = Math.max(l.h, Math.ceil(size * lines * lineHeight))
      l.y -= (h - l.h) / 2
      l.h = h
    }
    l[k] = v
  }
}
// Change a video layer's speed with the chosen mode. When the layer grows past its scene, the scene
// grows with it (layers that ended with the scene follow), so nothing is cut off silently.
function applySpeed(l, speed, rerender = true) {
  setSpeed(l, speed, prefs.speedMode)
  if (l.out > scene.n) {
    resizeScene(l.out)
    toast('片段 ' + scene.id + ' 延长到 ' + scene.n + ' 帧以容纳 ' + l.speed + '× 的素材')
  } else toast('倍速 ' + l.speed + '× · ' + (l.out - l.in) + ' 帧')
  if (rerender) refresh()
}
function applySceneSpeed(speed) {
  const before = scene.n,
    ratio = local / before
  setSceneSpeed(scene, speed)
  frame = entry.start + Math.min(scene.n - 1, Math.round(ratio * scene.n))
  toast(scene.id + ' 整段 ' + (scene.speed || 1) + '×：' + before + ' → ' + scene.n + ' 帧')
}
const panel = $('#inspector')
panel.addEventListener('focusin', (e) => {
  if (e.target.dataset.prop) {
    pause()
    compare(false)
  }
})
panel.addEventListener('input', (e) => {
  const el = e.target
  // Duration and speed apply on commit only: each keystroke would otherwise resize the layer.
  if (!el.dataset.prop || ['duration', 'speed', 'sceneSpeed'].includes(el.dataset.prop)) return
  if (!el.dataset.editing) {
    remember()
    el.dataset.editing = 'true'
  }
  changeProp(el)
  draw()
  selection()
})
panel.addEventListener('change', (e) => {
  const el = e.target
  if (el.id === 'speedMode') {
    prefs.speedMode = el.value
    return store.set('speedMode', el.value)
  }
  if (!el.dataset.prop) return
  if (!el.dataset.editing) remember()
  changeProp(el)
  delete el.dataset.editing
  if (el.dataset.prop === 'speed' || el.dataset.prop === 'sceneSpeed') return refresh()
  // Keep this form mounted so a blur does not swallow the next click or Tab.
  index = indexScenes(project)
  locate()
  const l = layer()
  if (el.dataset.prop === 'align') props()
  if (l && (el.dataset.prop === 'in' || el.dataset.prop === 'out')) {
    frame = entry.start + clamp(local, l.in, l.out - 1)
    locate()
  }
  if (el.type === 'number') {
    if (el.dataset.prop === 'duration') {
      el.value = scene.n
      props()
    } else if (l) {
      const p = at(l, local)
      const read = (k) => panel.querySelector('[data-prop="' + k + '"]')
      for (const key of [
        ...transformKeys,
        'in',
        'out',
        'size',
        'lineHeight',
        'speed',
        'offset',
        'fadeIn',
        'fadeOut',
        'stroke',
        'line',
        'radius',
      ]) {
        const input = read(key)
        if (input && input.type === 'number' && p[key] != null)
          input.value = Math.round(p[key] * (key === 'opacity' ? 100 : 1) * 100) / 100
      }
      read('in').max = l.out - 1
      read('out').min = l.in + 1
      if (l.crop) l.crop.forEach((v, i) => (read('c' + i).value = v))
      if (el.value === '') props()
    }
  }
  updateList()
  tl.timeline(index, scene, selected)
  time()
  selection()
  draw()
  status()
})
function showDialog(title, content) {
  modal.innerHTML =
    '<div class="dlghead"><strong>' +
    esc(title) +
    '</strong><div class="spacer"></div>' +
    btn('close', 'x', '关闭') +
    '</div>' +
    content
  if (!modal.open) modal.showModal()
}
let exportJob = null
// Export settings are remembered per viewer. A chosen save location goes through the browser's
// own save dialog (File System Access API), so the file can land in any folder.
let saveHandle = null
const sizes4K = [
  [2160, '3840 × 2160　4K'],
  [1440, '2560 × 1440　2K'],
  [1080, '1920 × 1080　全高清'],
  [720, '1280 × 720'],
  [480, '854 × 480　预览'],
]
function exportName(scope) {
  return project.name + '-' + (scope === 'all' ? 'full' : scope === 'chapter' ? scene.chapter : scene.id)
}
function exportDialog() {
  const last = store.get('export') || {}
  const height = last.height || 1080,
    fps = last.fps || 30
  const option = (value, label, chosen) =>
    '<option value="' + value + '"' + (value === chosen ? ' selected' : '') + '>' + label + '</option>'
  const canPick = typeof window.showSaveFilePicker === 'function'
  saveHandle = null
  showDialog(
    '导出 MP4',
    '<div class="dlgbody"><p>导出范围</p><select id="extent">' +
      option('all', '完整工程 · ' + tc(index.total), 'all') +
      option('scene', '当前片段 · ' + esc(scene.id + ' ' + scene.name)) +
      option('chapter', '当前章节 · ' + esc(scene.chapter + ' ' + (project.chapters[scene.chapter] || ''))) +
      '</select><div class="pair"><label><p>尺寸</p><select id="quality">' +
      sizes4K.map(([h, label]) => option(h, label, height)).join('') +
      '</select></label><label><p>帧率</p><select id="fps">' +
      [24, 25, 30, 50, 60].map((f) => option(f, f + ' fps' + (f === 30 ? '（工程帧率）' : ''), fps)).join('') +
      '</select></label></div><p>文件名</p><input id="exportName" spellcheck="false" value="' +
      esc(exportName('all')) +
      '" /><p>保存位置</p><div class="choice">' +
      '<label><input type="radio" name="dest" value="project"' +
      (last.dest !== 'pick' || !canPick ? ' checked' : '') +
      ' />工程的 exports 文件夹</label>' +
      '<label><input type="radio" name="dest" value="pick"' +
      (!canPick ? ' disabled' : last.dest === 'pick' ? ' checked' : '') +
      ' />选择文件夹…<span id="picked"></span></label></div>' +
      '<p class="hint">H.264 · 无音轨。工程以 30 fps 编辑，其他帧率按真实时间重新采样。导出期间请保持页面打开。</p>' +
      '<button class="primary wide" data-do="render">开始导出</button></div>',
  )
  $('#extent').onchange = () => ($('#exportName').value = exportName($('#extent').value))
  // Choosing "选择文件夹…" opens the save dialog at once, while the click still counts as a user action.
  modal.querySelector('[name=dest][value=pick]').onchange = () =>
    pickSaveLocation().catch(() => {
      if (!saveHandle) modal.querySelector('[name=dest][value=project]').checked = true
    })
}
async function pickSaveLocation() {
  const name = ($('#exportName').value.trim() || exportName($('#extent').value)).replace(/\.mp4$/i, '') + '.mp4'
  saveHandle = await window.showSaveFilePicker({
    id: 'vvs-export',
    suggestedName: name,
    types: [{ description: 'MP4 视频', accept: { 'video/mp4': ['.mp4'] } }],
  })
  $('#picked').textContent = ' · ' + saveHandle.name
  $('#exportName').value = saveHandle.name.replace(/\.mp4$/i, '')
}
async function render() {
  if (exportJob) return
  const scope = $('#extent').value,
    height = +$('#quality').value,
    fps = +$('#fps').value,
    dest = modal.querySelector('[name=dest]:checked').value
  const name = ($('#exportName').value.trim() || exportName(scope)).replace(/\.mp4$/i, '') + '.mp4'
  // The save dialog needs this click's user activation, so ask before encoding starts.
  if (dest === 'pick' && !saveHandle) {
    try {
      await pickSaveLocation()
    } catch {
      return
    }
  }
  store.set('export', { height, fps, dest })
  const scenes =
    scope === 'all'
      ? project.scenes
      : scope === 'chapter'
        ? project.scenes.filter((s) => s.chapter === scene.chapter)
        : [scene]
  const handle = dest === 'pick' ? saveHandle : null
  exportJob = new AbortController()
  showDialog(
    '正在导出',
    '<div class="dlgbody"><progress max="1" value="0"></progress><p id="progress">准备素材…</p><button data-do="close" class="wide secondary">取消导出</button></div>',
  )
  const { signal } = exportJob
  try {
    const { encode } = await import('./export.js')
    const blob = await encode(
      project,
      scenes,
      { height, fps },
      (done, total, id) => {
        $('progress').value = done / total
        $('#progress').textContent =
          id + '  ·  ' + done + ' / ' + total + ' 帧　' + Math.floor((done / total) * 100) + '%'
      },
      signal,
    )
    signal.throwIfAborted()
    $('#progress').textContent = '写入文件…'
    if (handle) {
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      showDialog(
        '导出完成',
        '<div class="dlgbody"><p>已保存为 ' + esc(handle.name) + '（' + height + 'p · ' + fps + ' fps），位置是你刚才选择的文件夹。</p></div>',
      )
    } else {
      const r = await request('/api/export?name=' + encodeURIComponent(name), blob)
      showDialog(
        '导出完成',
        '<div class="dlgbody"><p>' +
          esc(folder + '/' + r.file) +
          '</p><a class="primary wide" href="/' +
          encodeURI(r.file) +
          '" target="_blank" rel="noopener">查看成片</a></div>',
      )
    }
  } catch (e) {
    if (signal.aborted) {
      modal.close()
      toast('已取消导出')
    } else showDialog('导出失败', '<div class="dlgbody"><p>' + esc(e.message) + '</p></div>')
  } finally {
    exportJob = null
  }
}
modal.oncancel = (e) => {
  if (exportJob) {
    e.preventDefault()
    exportJob.abort()
  }
}
function useAsset(a, how) {
  if (how === 'replace') {
    const l = layer()
    if (!l || l.locked || !l.file) return
    remember()
    l.type = a.type
    l.file = a.file
    l.name = a.file.split('/').pop()
    delete l.crop
    delete l.blend
    l.offset = 0
    l.speed = 1
    replacing = false
    refresh()
  } else if (how === 'insert') {
    remember()
    const s = {
      id: newID(),
      name: a.file.split('/').pop(),
      chapter: scene.chapter,
      ref: scene.ref,
      kind: '新增素材',
      n: a.frames || 90,
      desc: '独立素材片段。',
      thumb: a.thumb,
      layers: [],
    }
    const r = Math.min(W / a.w, H / a.h)
    s.layers.push({
      id: uid(),
      type: a.type,
      name: s.name,
      file: a.file,
      x: (W - a.w * r) / 2,
      y: (H - a.h * r) / 2,
      w: a.w * r,
      h: a.h * r,
      angle: 0,
      opacity: 1,
      offset: 0,
      speed: 1,
      in: 0,
      out: s.n,
    })
    project.scenes.splice(project.scenes.indexOf(scene) + 1, 0, s)
    index = indexScenes(project)
    jumpTo(s)
    switchTab('scenes')
  } else add(a.type, a)
}
function assetDialog(idx) {
  const a = project.library[idx]
  const tag =
    a.type === 'image'
      ? '<img src="' + mediaURL(a.file) + '">'
      : '<video muted controls playsinline src="' + mediaURL(a.file) + '"></video>'
  showDialog(
    a.file.split('/').at(-1),
    '<div class="dlgbody" data-idx="' +
      idx +
      '">' +
      tag +
      '<p>' +
      a.w +
      ' × ' +
      a.h +
      (a.frames ? '　·　' + tc(a.frames) : '') +
      '</p>' +
      (layer()?.file && !layer().locked
        ? '<button class="wide ' +
          (replacing ? 'primary' : 'secondary') +
          '" data-do="use-replace">替换「' +
          esc(layer().name) +
          '」</button>'
        : '') +
      '<button class="wide ' +
      (!replacing ? 'primary' : 'secondary') +
      '" data-do="use-add">添加为新图层</button><button class="wide secondary" data-do="use-insert">插入为下一片段</button></div>',
  )
}
async function importAsset(file) {
  const url = URL.createObjectURL(file),
    isVideo = /\.(mp4|webm|mov)$/i.test(file.name)
  const el = document.createElement(isVideo ? 'video' : 'img')
  try {
    await new Promise((resolve, reject) => {
      el.onerror = () => reject(Error('无法解码 ' + file.name))
      if (isVideo) {
        el.preload = 'metadata'
        el.onloadedmetadata = resolve
      } else el.onload = resolve
      el.src = url
    })
    if (isVideo && (!isFinite(el.duration) || el.duration <= 0)) throw Error('无效时长')
    const r = await request('/api/import?name=' + encodeURIComponent(file.name), file)
    remember()
    const entry = {
      file: r.file,
      type: isVideo ? 'video' : 'image',
      w: el.videoWidth || el.naturalWidth,
      h: el.videoHeight || el.naturalHeight,
      frames: isVideo ? Math.max(1, Math.round(el.duration * 30)) : 0,
    }
    project.library.unshift(entry)
    return entry
  } finally {
    URL.revokeObjectURL(url)
  }
}
$('#importer').onchange = async (e) => {
  const files = [...e.target.files]
  e.target.value = ''
  for (const f of files) {
    try {
      await importAsset(f)
      switchTab('media')
      toast('素材已加入，点击素材即可使用')
    } catch (error) {
      toast(error.message)
    }
  }
}
function loadProject(data) {
  validate(data)
  if (!confirm('在编辑器中载入此工程？未保存的修改可通过撤销恢复，保存后才会写入磁盘。')) return
  remember()
  compare(false)
  project = data
  selected = ''
  index = indexScenes(data)
  frame = 0
  refresh(true)
  ensureComponents()
  switchTab('scenes')
}
$('#opener').onchange = async (e) => {
  try {
    if (e.target.files.length) loadProject(JSON.parse(await e.target.files[0].text()))
  } catch (error) {
    toast(error.message)
  }
  e.target.value = ''
}
function help() {
  showDialog(
    '操作指南',
    '<div class="dlgbody help"><p>点击左边片段定位到中间帧。点击画布选择图层，拖动定位，缩放手柄默认等比，按 Shift 可自由缩放。双击文字修改内容。</p><p>按 K 在当前帧添加变换关键帧，再移到下一帧或指定时间调整位置，自动生成关键帧。拖时间条两端修剪图层。</p><p>时间码按 分 : 秒 : 帧 显示。片段和图层的结束帧不参与显示。影片竖线可拖动定位。</p><p>空格　播放或暂停<br>← / →　逐帧　　Shift + ← / →　逐秒<br>T　文字　　G　辅助线　　V　对照原片<br>⌘S　保存　　⌘Z　撤销　　⇧⌘Z　重做<br>⌘D　复制　　S　按时间码拆分　　K　关键帧<br>⌘ / Ctrl + 滚轮　缩放时间轴<br>Shift 或 ⌘ 点击　多选图层　　⌘A　选中片段内全部图层<br>时间轴空白处拖动，或 Shift + 拖动　框选</p><p>片段属性里可以整段变速。素材可以从素材库或访达直接拖到时间轴、画布或片段轨道上。</p><p>点击时间轴上的图层条只会选中它，播放头不动。多选后拖动可以整体移动时间或位置。视频图层的倍速可以在属性面板里调，也可以按住 ⌥/Alt 拖动图层条的右端直接拉伸。</p><p>拆分时可输入 00:10:00、10s、300f 或 +15f。选中图层时只拆该图层，否则拆整个片段。拖动面板边缘可调整宽度，双击还原。agent 修改 project.json 后编辑器会自动刷新。</p></div>',
  )
}
async function action(a, el) {
  if (a === 'play') return play()
  if (a === 'close') {
    if (exportJob) exportJob.abort()
    else modal.close()
    return
  }
  if (a === 'save') return save()
  if (a === 'fullscreen')
    return document.fullscreenElement ? document.exitFullscreen() : $('#monitor').requestFullscreen()
  pause()
  const l = layer(),
    i = scene.layers.indexOf(l),
    idx = project.scenes.indexOf(scene)
  if (a.startsWith('use-')) {
    const asset = project.library[+$('.dlgbody').dataset.idx]
    modal.close()
    useAsset(asset, a.slice(4))
    return
  }
  if (['arrow', 'rect', 'ellipse', 'text'].includes(a)) return add(a)
  switch (a) {
    case 'undo':
      return history(undo, redo)
    case 'redo':
      return history(redo, undo)
    case 'help':
      return help()
    case 'viewVersion':
      return viewVersion(el.dataset.rev)
    case 'restoreVersion':
      return restoreVersion()
    case 'mark':
      return setMarking(!marking)
    case 'unmark':
      marks = marks.filter((m) => m.id !== el.dataset.for)
      return saveMarks()
    case 'clearMarks':
      if (!confirm('清除全部 ' + marks.length + ' 个标记？')) return
      marks = []
      return saveMarks()
    case 'gomark': {
      const m = marks.find((it) => it.id === el.dataset.for)
      const o = m && index.list.find((it) => it.s.id === m.scene)
      if (o) seek(o.start + m.frame, true)
      return
    }
    case 'guides':
      $('#guides').hidden = !$('#guides').hidden
      button(a).classList.toggle('active', !$('#guides').hidden)
      return
    case 'compare':
      return compare(!comparing)
    case 'prev':
      return jumpTo(index.list[Math.max(0, index.list.indexOf(entry) - 1)].s)
    case 'next':
      return jumpTo((index.list[index.list.indexOf(entry) + 1] || entry).s)
    case 'back':
      return seek(frame - 1)
    case 'forth':
      return seek(frame + 1)
    case 'jump': {
      const raw = prompt('输入 分:秒:帧（00:10:00）、秒数（10）或 10s、300f、+15f', tc(frame))
      if (!raw) return
      const dest = parseTime(raw, frame)
      if (!isFinite(dest)) return toast('时间码无效')
      return seek(dest, true)
    }
    case 'key':
      return keyframe()
    case 'prevkey':
    case 'nextkey': {
      const key =
        a === 'prevkey'
          ? l.keys?.findLast((k) => k.t < local && k.t >= l.in)
          : l.keys?.find((k) => k.t > local && k.t < l.out)
      if (key) seek(entry.start + key.t, true)
      else toast('没有更多关键帧')
      return
    }
    case 'eye':
    case 'lock': {
      const target = scene.layers.find((o) => o.id === el.dataset.for)
      if (!target) return
      remember()
      const k = a === 'eye' ? 'hidden' : 'locked'
      target[k] = !target[k]
      refresh()
      return
    }
    case 'split':
      return splitDialog()
    case 'doSplit':
      return doSplit()
    case 'syncLoad':
      modal.close()
      if (incoming) applyDisk(incoming)
      return
    case 'syncKeep':
      modal.close()
      if (incoming) revision = incoming.revision
      toast('已保留这里的修改，保存后覆盖磁盘版本')
      return
    case 'theme':
      return setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light')
    case 'copy':
      remember()
      if (l && picked.size) {
        const dups = selectedLayers().map((o) => {
          const dup = structuredClone(o)
          dup.id = uid()
          dup.locked = false
          dup.name += ' 副本'
          for (const p of [dup, ...(dup.keys || [])]) {
            p.x += 28
            p.y += 28
          }
          scene.layers.splice(scene.layers.indexOf(o) + 1, 0, dup)
          return dup.id
        })
        picked.clear()
        dups.slice(0, -1).forEach((id) => picked.add(id))
        select(dups.at(-1), false, true)
      } else if (l) {
        const dup = structuredClone(l)
        dup.id = uid()
        dup.locked = false
        dup.name += ' 副本'
        for (const p of [dup, ...(dup.keys || [])]) {
          p.x += 28
          p.y += 28
        }
        scene.layers.splice(i + 1, 0, dup)
        select(dup.id)
      } else {
        const copy = copyScene()
        project.scenes.splice(idx + 1, 0, copy)
        index = indexScenes(project)
        jumpTo(copy)
      }
      return
    case 'hideScene':
      if (index.list.length === 1) return toast('至少保留一个可见片段')
      remember()
      scene.hidden = true
      selected = ''
      frame = entry.start
      refresh(true)
      return
    case 'restoreScene': {
      const restored = project.scenes.find((s) => s.id === el.dataset.for && s.hidden)
      if (!restored) return
      remember()
      delete restored.hidden
      index = indexScenes(project)
      jumpTo(restored, true)
      return
    }
    case 'delete':
      if (l && picked.size) {
        const doomed = selectedLayers().filter((o) => !o.locked)
        if (doomed.length < picked.size + 1) toast('已锁定的图层没有删除')
        remember()
        scene.layers = scene.layers.filter((o) => !doomed.includes(o))
        select('')
      } else if (l) {
        if (l.locked) return toast('请先解锁图层')
        remember()
        scene.layers.splice(i, 1)
        select('')
      } else {
        if (index.list.length === 1) return toast('至少保留一个可见片段')
        if (!confirm('删除片段 ' + scene.id + ' 和其中的所有图层？')) return
        remember()
        project.scenes.splice(idx, 1)
        frame = entry.start
        refresh(true)
      }
      return
    case 'earlier':
    case 'later': {
      const other = index.list[index.list.indexOf(entry) + (a === 'earlier' ? -1 : 1)]
      if (!other) return
      remember()
      project.scenes[project.scenes.indexOf(other.s)] = scene
      project.scenes[idx] = other.s
      index = indexScenes(project)
      jumpTo(scene, true)
      return
    }
    case 'up':
    case 'down': {
      const dest = i + (a === 'up' ? 1 : -1)
      if (!scene.layers[dest]) return
      remember()
      scene.layers.splice(i, 1)
      scene.layers.splice(dest, 0, l)
      refresh()
      tl.focusTrack()
      return
    }
    case 'layerProps':
      return select(
        scene.layers.findLast((o) => !o.locked && active(o, local))?.id || scene.layers.at(-1)?.id,
      )
    case 'sceneProps':
      return select('')
    case 'selectAll': {
      const ids = scene.layers.filter((o) => !o.locked).map((o) => o.id)
      if (!ids.length) return
      picked.clear()
      ids.slice(0, -1).forEach((id) => picked.add(id))
      return select(ids.at(-1), false, true)
    }
    case 'sceneSpeed':
      remember()
      applySceneSpeed(+el.dataset.v)
      return refresh()
    case 'setSpeed':
      if (!l) return
      remember()
      return applySpeed(l, +el.dataset.v)
    case 'layers':
    case 'media':
      replacing = false
      return switchTab(a)
    case 'import':
      return $('#importer').click()
    case 'replace':
      replacing = true
      switchTab('media')
      toast('点击素材，再选择替换当前图层')
      return
    case 'uncrop':
      remember()
      delete l.crop
      refresh()
      return
    case 'fold':
      if (folded.size) folded.clear()
      else Object.keys(project.chapters).forEach((c) => folded.add(c))
      updateList()
      return
    case 'in':
    case 'out':
    case 'fit': {
      const z = $('#zoom')
      z.value = a === 'fit' ? 0 : +z.value + (a === 'in' ? 8 : -8)
      z.oninput()
      return
    }
    case 'open':
      return $('#opener').click()
    case 'rename': {
      const newName = prompt('工程名称', project.name)?.trim()
      if (newName) {
        remember()
        project.name = newName.slice(0, 55)
        status()
      }
      return
    }
    case 'download': {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
      )
      link.download = project.name + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 2000)
      return
    }
    case 'export':
      return exportDialog()
    case 'render':
      return render()
  }
}
function run(a, el) {
  action(a, el).catch((e) => {
    console.error(e)
    toast(e.message, 6000)
  })
}
query.oninput = () => {
  folded.clear()
  updateList()
  list.scrollTop = 0
}
document.addEventListener('click', (e) => {
  const item = e.target.closest('[data-do],[data-tab],[data-scene],[data-ch],[data-layer],[data-asset]')
  if (!e.target.closest('#projectMenu summary')) $('#projectMenu').open = false
  if (!item) return
  const d = item.dataset
  if (d.do) return run(d.do, item)
  if (d.tab) return switchTab(d.tab)
  if (d.ch) {
    if (folded.has(d.ch)) folded.delete(d.ch)
    else folded.add(d.ch)
    return updateList()
  }
  pause()
  if (d.scene)
    return jumpTo(
      project.scenes.find((s) => s.id === d.scene),
      true,
    )
  if (d.layer) {
    if (e.shiftKey || e.metaKey || e.ctrlKey) return togglePick(d.layer)
    // The timeline's own rows never move the playhead; the layer list jumps to an off-screen layer.
    return select(d.layer, !item.closest('#timeline'))
  }
  if (d.asset != null) return assetDialog(+d.asset)
})
document.addEventListener('keydown', (e) => {
  if (modal.open) return
  const k = e.key.toLowerCase(),
    cmd = e.ctrlKey || e.metaKey
  if (cmd && k === 's') {
    e.preventDefault()
    document.activeElement.blur()
    return run('save')
  }
  if (e.target.closest('input:not([type=range]),textarea,select,[contenteditable]')) {
    if (k === 'escape' || (k === 'enter' && e.target.tagName !== 'TEXTAREA')) e.target.blur()
    return
  }
  if (e.altKey) return
  if (k === 'escape' && marking) return setMarking(false)
  const a = cmd
    ? { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', d: 'copy', a: 'selectAll' }[k]
    : {
        ' ': 'play',
        s: 'split',
        k: 'key',
        v: 'compare',
        g: 'guides',
        t: 'text',
        m: 'mark',
        delete: 'delete',
        backspace: 'delete',
        escape: 'sceneProps',
      }[k]
  if (a) {
    e.preventDefault()
    run(a)
  }
  if (k === 'arrowleft' || k === 'arrowright') {
    e.preventDefault()
    pause()
    seek(frame + (k === 'arrowright' ? 1 : -1) * (e.shiftKey ? 30 : 1))
  }
})
// Pointer gestures commit a single undo step, regardless of the number of move events.
function gesture(e, move, end) {
  const stop = (ev) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    end?.(ev)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  e.preventDefault()
}
// Drag several selected layers on the canvas together.
function moveGroup(e, l) {
  promote(l.id)
  const group = selectedLayers().filter((o) => !o.locked && active(o, local))
  const starts = group.map((o) => ({ o, p: at(o, local) }))
  const [x, y] = point(e)
  let moved = false
  gesture(
    e,
    (ev) => {
      const [nx, ny] = point(ev)
      if (!moved && Math.hypot(nx - x, ny - y) < 3) return
      if (!moved) {
        remember()
        moved = true
      }
      for (const { o, p } of starts) change(o, local, { x: Math.round(p.x + nx - x), y: Math.round(p.y + ny - y) })
      selection()
      draw()
    },
    () => moved && refresh(),
  )
}
function rotate(x, y, degrees) {
  const r = (degrees * Math.PI) / 180
  return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)]
}
function point(e) {
  const r = screen.getBoundingClientRect()
  return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height]
}
function hit(e) {
  const [x, y] = point(e)
  return scene.layers.findLast((l) => {
    if (!active(l, local) || l.locked) return false
    const p = at(l, local)
    const [u, v] = rotate(x - p.x - p.w / 2, y - p.y - p.h / 2, -p.angle)
    return Math.abs(u) <= p.w / 2 && Math.abs(v) <= p.h / 2
  })
}
screen.onpointerdown = (e) => {
  if (e.button !== 0 || comparing) return
  if (e.target.closest('.mark, .marknote')) return
  if (marking) return startMark(e)
  pause()
  const corner = e.target.dataset.corner
  const l = corner ? layer() : hit(e)
  if (l && !corner && (e.shiftKey || e.metaKey || e.ctrlKey)) return togglePick(l.id)
  if (!l) return select('')
  if (!corner && picked.size && (l.id === selected || picked.has(l.id))) return moveGroup(e, l)
  if (panel.contains(document.activeElement)) document.activeElement.blur()
  if (l.id !== selected) select(l.id)
  const p = at(l, local),
    [x, y] = point(e)
  const cx = p.x + p.w / 2,
    cy = p.y + p.h / 2
  let moved = false
  gesture(
    e,
    (ev) => {
      const [nx, ny] = point(ev),
        dx = nx - x,
        dy = ny - y
      if (!moved && Math.hypot(dx, dy) < 3) return
      if (!moved) {
        remember()
        moved = true
      }
      let values = {}
      if (corner === 'rotate') {
        const delta = Math.atan2(ny - cy, nx - cx) - Math.atan2(y - cy, x - cx)
        const step = ev.shiftKey ? 15 : 1
        values.angle = Math.round((p.angle + (delta * 180) / Math.PI) / step) * step
      } else if (corner) {
        const [u, v] = rotate(dx, dy, -p.angle),
          sx = corner.includes('e') ? 1 : -1,
          sy = corner.includes('s') ? 1 : -1
        let w = Math.max(3, p.w + u * sx),
          h = Math.max(3, p.h + v * sy)
        if (!ev.shiftKey) {
          const factor = Math.abs(w - p.w) / p.w > Math.abs(h - p.h) / p.h ? w / p.w : h / p.h
          w = p.w * factor
          h = p.h * factor
        }
        const [ox, oy] = rotate((sx * (w - p.w)) / 2, (sy * (h - p.h)) / 2, p.angle)
        values = { x: cx + ox - w / 2, y: cy + oy - h / 2, w, h }
        if (l.type === 'text' && !l.keys?.length) l.size = Math.max(1, Math.round((p.size * h) / p.h))
      } else {
        values = { x: Math.round(p.x + dx), y: Math.round(p.y + dy) }
        if (!ev.altKey) {
          if (Math.abs(values.x + p.w / 2 - W / 2) < 7) values.x = (W - p.w) / 2
          if (Math.abs(values.y + p.h / 2 - H / 2) < 7) values.y = (H - p.h) / 2
        }
      }
      change(l, local, values)
      selection()
      draw()
      for (const [k, v] of Object.entries(values)) {
        const input = $('[data-prop="' + k + '"]')
        if (input) input.value = Math.round(v * 100) / 100
      }
    },
    () => {
      if (moved) refresh()
    },
  )
}
screen.onpointermove = (e) => {
  if (!e.buttons) screen.style.cursor = !comparing && hit(e) ? 'move' : 'default'
}
screen.ondblclick = () => {
  if (layer()?.type === 'text' && !comparing) {
    $('textarea').focus()
    $('textarea').select()
  }
}
$('#zoom').oninput = () => {
  tl.timeline(index, scene, selected)
  tl.center(frame)
}
function scrub(e) {
  dragging = true
  const run = (ev) => seek(tl.frameAt(ev.clientX))
  run(e)
  gesture(e, run, () => {
    dragging = false
    props()
    time()
  })
}
$('#head').onpointerdown = (e) => {
  pause()
  scrub(e)
}
// Timeline bars. Clicking selects without moving the playhead (it moves only to reach another
// scene); Shift or ⌘/Ctrl adds to the selection. Dragging the middle moves every selected layer,
// the ends trim one layer, and ⌥/Alt on the end stretches a video to a new speed.
$('#strip').onpointerdown = (e) => {
  if (e.button !== 0) return
  pause()
  const bar = e.target.closest('.block'),
    f = tl.frameAt(e.clientX)
  if (!bar) {
    if (e.target.closest('.clip')) select('')
    // The ruler and the scene row scrub; empty track space starts a box selection.
    return e.target.closest('.sticky') ? scrub(e) : boxSelect(e)
  }
  const obj = index.list.find((o) => o.s.id === bar.dataset.owner)
  const l = obj.s.layers.find((l) => l.id === bar.dataset.id)
  const delta = e.target.dataset.trim,
    k = e.target.dataset.k
  if (obj.s !== scene) seek(obj.start + clamp(f - obj.start, l.in, l.out - 1))
  if (k != null) {
    seek(obj.start + +k)
    select(l.id)
    if (!l.locked) dragKey(e, obj, l, +k)
    return
  }
  // With Shift or ⌘/Ctrl, a click toggles this bar and a drag draws a selection box, even
  // starting on a bar: dense timelines have little empty space to start one from.
  if (e.shiftKey || e.metaKey || e.ctrlKey) return boxSelect(e, l.id)
  const member = l.id === selected || picked.has(l.id)
  if (!member) select(l.id)
  else promote(l.id)
  if (l.locked) return
  const stretch = delta === 'out' && e.altKey && mediaKind(l) === 'video'
  const group = delta ? [l] : selectedLayers().filter((x) => !x.locked)
  const bases = group.map((x) => ({ x, in: x.in, out: x.out, speed: x.speed, keys: structuredClone(x.keys || []), offset: x.offset }))
  const lo = Math.min(...bases.map((b) => b.in)),
    hi = Math.max(...bases.map((b) => b.out))
  let moved = false
  gesture(
    e,
    (ev) => {
      const diff = Math.round((ev.clientX - e.clientX) / tl.unit)
      if (!moved && diff === 0) return
      if (!moved) {
        remember()
        moved = true
      }
      const base = bases[0]
      if (stretch) {
        stretchLayer(l, base, Math.min(base.out + diff, scene.n))
        const badge = $('.block[data-id="' + l.id + '"] .speed')
        if (badge) badge.textContent = l.speed + '×'
        toast('倍速 ' + l.speed + '× · ' + (l.out - l.in) + ' 帧', 1200)
      } else if (delta === 'in') {
        l.in = clamp(base.in + diff, 0, l.out - 1)
        if (mediaKind(l) === 'video') l.offset = Math.max(0, base.offset + (l.in - base.in) * l.speed)
        delete l.fadeStart
      } else if (delta === 'out') {
        l.out = clamp(base.out + diff, l.in + 1, scene.n)
        delete l.fadeEnd
      } else {
        const d = clamp(diff, -lo, scene.n - hi)
        for (const b of bases) {
          b.x.in = b.in + d
          b.x.out = b.out + d
          if (b.keys.length) b.x.keys = b.keys.map((key) => ({ ...key, t: key.t + d }))
          delete b.x.fadeStart
          delete b.x.fadeEnd
        }
      }
      for (const { x } of bases) {
        const b = $('.block[data-id="' + x.id + '"]')
        if (!b) continue
        b.style.left = (obj.start + x.in) * tl.unit + 'px'
        b.style.width = (x.out - x.in) * tl.unit + 'px'
      }
      draw()
      selection()
      props()
    },
    () => {
      if (moved) refresh()
      // A plain click on one member of a group narrows the selection to it.
      else if (member && picked.size) select(l.id)
    },
  )
}
// Box selection on the tracks: drag a rectangle to select every bar it touches in the scene under
// the pointer; Shift or ⌘/Ctrl adds to the current selection. Without a drag, a click on empty space
// moves the playhead and a modified click on a bar toggles that bar.
function boxSelect(e, clicked) {
  const strip = $('#strip')
  const start = tl.frameAt(e.clientX)
  if (loc(start).s !== scene) seek(start)
  const keep = e.shiftKey || e.metaKey || e.ctrlKey
  const base = new Set(keep ? [selected, ...picked].filter(Boolean) : [])
  const origin = strip.getBoundingClientRect()
  const x0 = e.clientX - origin.left,
    y0 = e.clientY - origin.top
  const band = document.createElement('div')
  band.className = 'marquee'
  let chosen = base,
    moved = false
  gesture(
    e,
    (ev) => {
      const x1 = ev.clientX - origin.left,
        y1 = ev.clientY - origin.top
      if (!moved && Math.hypot(x1 - x0, y1 - y0) < 4) return
      if (!moved) strip.append(band)
      moved = true
      const r = { l: Math.min(x0, x1), t: Math.min(y0, y1), r: Math.max(x0, x1), b: Math.max(y0, y1) }
      Object.assign(band.style, { left: r.l + 'px', top: r.t + 'px', width: r.r - r.l + 'px', height: r.b - r.t + 'px' })
      chosen = new Set(base)
      for (const b of strip.querySelectorAll('.block[data-owner="' + scene.id + '"]')) {
        const hit = b.offsetLeft < r.r && b.offsetLeft + b.offsetWidth > r.l && b.offsetTop < r.b && b.offsetTop + b.offsetHeight > r.t
        if (hit) chosen.add(b.dataset.id)
        b.classList.toggle('picked', chosen.has(b.dataset.id))
      }
    },
    (ev) => {
      band.remove()
      if (!moved) return clicked ? togglePick(clicked) : seek(tl.frameAt(ev.clientX))
      const ids = scene.layers.map((l) => l.id).filter((id) => chosen.has(id))
      picked.clear()
      ids.slice(0, -1).forEach((id) => picked.add(id))
      select(ids.at(-1) || '', false, true)
      if (ids.length > 1) toast('已选中 ' + ids.length + ' 个图层')
    },
  )
}
// Drop media on the timeline (at that frame, fitted to the frame; on the scene row it becomes a new
// scene after the one there) or on the canvas (at the current frame, centred where it lands).
// Files from Finder are imported first; dropped on the media panel they are only imported.
const dragKind = (e) =>
  e.dataTransfer.types.includes('application/x-vvs-asset') ? 'asset' : e.dataTransfer.types.includes('Files') ? 'files' : null
list.addEventListener('dragstart', (e) => {
  const tile = e.target.closest('.asset')
  if (!tile) return
  e.dataTransfer.setData('application/x-vvs-asset', tile.dataset.asset)
  e.dataTransfer.effectAllowed = 'copy'
})
async function droppedAssets(e) {
  const idx = e.dataTransfer.getData('application/x-vvs-asset')
  if (idx !== '') return [project.library[+idx]]
  const assets = []
  for (const f of e.dataTransfer.files)
    try {
      assets.push(await importAsset(f))
    } catch (error) {
      toast(error.message)
    }
  return assets
}
// A file dropped anywhere else would make the browser open it and leave the editor.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => dragKind(e) === 'files' && e.preventDefault())
for (const zone of [$('#scroll'), $('#stage'), $('#library')]) {
  zone.addEventListener('dragover', (e) => {
    if (!dragKind(e) || (zone.id === 'library' && dragKind(e) !== 'files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    zone.classList.add('dropping')
    if (zone.id === 'scroll') {
      const line = $('#dropline')
      line.hidden = false
      line.style.left = $('#gutter').offsetWidth + tl.frameAt(e.clientX) * tl.unit - zone.scrollLeft + 'px'
    }
  })
  zone.addEventListener('dragleave', (e) => {
    if (zone.contains(e.relatedTarget)) return
    zone.classList.remove('dropping')
    $('#dropline').hidden = true
  })
  zone.addEventListener('drop', async (e) => {
    if (!dragKind(e)) return
    e.preventDefault()
    zone.classList.remove('dropping')
    $('#dropline').hidden = true
    pause()
    const onRow = !!e.target.closest('.filmstrip'),
      f = tl.frameAt(e.clientX),
      spot = point(e)
    const assets = await droppedAssets(e)
    if (!assets.length) return
    if (zone.id === 'library') return switchTab('media')
    if (zone.id === 'scroll') seek(onRow ? loc(f).start : f)
    for (const a of assets) {
      if (zone.id === 'scroll' && onRow) useAsset(a, 'insert')
      else add(a.type, a, zone.id === 'stage' ? { at: spot } : { fill: true })
    }
    toast('已添加 ' + assets.length + ' 个素材')
  })
}
// Drag a keyframe diamond along the layer: whole frames, inside the layer's in/out,
// never onto another keyframe. The playhead follows so the canvas shows the moved pose.
function dragKey(e, obj, l, from) {
  const key = l.keys.find((k) => k.t === from)
  if (!key) return
  const taken = new Set(l.keys.filter((k) => k !== key).map((k) => k.t))
  let moved = false
  gesture(
    e,
    (ev) => {
      const t = clamp(from + Math.round((ev.clientX - e.clientX) / tl.unit), l.in, l.out - 1)
      if (t === key.t || taken.has(t)) return
      if (!moved) {
        remember()
        moved = true
      }
      // select() re-rendered the timeline, so look the diamond up instead of keeping e.target.
      const diamond = $('.current.block .diamond[data-k="' + key.t + '"]')
      key.t = t
      l.keys.sort((a, b) => a.t - b.t)
      if (diamond) {
        diamond.dataset.k = t
        diamond.style.left = (t - l.in) * tl.unit + 'px'
      }
      frame = obj.start + t
      locate()
      time()
      draw()
      selection()
      props()
    },
    () => {
      if (moved) {
        refresh()
        toast('关键帧已移到第 ' + key.t + ' 帧')
      }
    },
  )
}
// Panel sizes and theme are per-viewer conveniences kept in localStorage, which may be unavailable.
const store = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem('vvs.' + k))
    } catch {
      return null
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('vvs.' + k, JSON.stringify(v))
    } catch {}
  },
}
const sizes = store.get('layout') || {}
prefs.speedMode = store.get('speedMode') === 'length' ? 'length' : 'range'
const limits = {
  left: () => [180, Math.min(520, innerWidth * 0.32)],
  right: () => [240, Math.min(620, innerWidth * 0.4)],
  timeline: () => [150, innerHeight * 0.65],
}
function resize(name, px, persist = true) {
  const root = document.documentElement.style
  if (px == null) root.removeProperty('--' + name)
  else root.setProperty('--' + name, clamp(px, ...limits[name]()) + 'px')
  if (!persist) return
  if (px == null) delete sizes[name]
  else sizes[name] = px
  store.set('layout', sizes)
}
for (const [name, px] of Object.entries(sizes)) if (limits[name]) resize(name, px, false)
// Sashes: the left one grows with the pointer, the right one and the timeline grow against it.
for (const sash of document.querySelectorAll('[data-sash]')) {
  const name = sash.dataset.sash
  sash.onpointerdown = (e) => {
    const el = { left: '#library', right: '#inspector', timeline: '#timeline' }[name]
    const start = name === 'timeline' ? $(el).offsetHeight : $(el).offsetWidth
    sash.classList.add('dragging')
    gesture(
      e,
      (ev) =>
        resize(
          name,
          name === 'left'
            ? start + ev.clientX - e.clientX
            : name === 'right'
              ? start + e.clientX - ev.clientX
              : start + e.clientY - ev.clientY,
        ),
      () => sash.classList.remove('dragging'),
    )
  }
  sash.ondblclick = () => resize(name, null)
}
function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  store.set('theme', theme)
  button('theme').innerHTML = icon(theme === 'light' ? 'moon' : 'sun')
  button('theme').title = theme === 'light' ? '切换到深色主题' : '切换到浅色主题'
}
setTheme(document.documentElement.dataset.theme || 'dark')
// ⌘/Ctrl + wheel (and trackpad pinch) zooms the timeline around the pointer.
$('#scroll').addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const scroller = $('#scroll'),
      zoom = $('#zoom')
    const x = e.clientX - scroller.getBoundingClientRect().left
    const f = (scroller.scrollLeft + x) / tl.unit
    zoom.value = clamp(+zoom.value - e.deltaY * (e.deltaMode ? 2 : 0.08), 0, 100)
    tl.timeline(index, scene, selected)
    scroller.scrollLeft = f * tl.unit - x
    tl.cursor(frame, false)
  },
  { passive: false },
)
function fit() {
  const stage = $('#stage')
  screen.style.width =
    Math.max(1, Math.min(stage.clientWidth - 42, ((stage.clientHeight - 38) * W) / H)) + 'px'
  selection()
}
new ResizeObserver(fit).observe($('#stage'))
new ResizeObserver(() => {
  tl.timeline(index, scene, selected)
  tl.cursor(frame)
}).observe($('#scroll'))
frame = 0
const anchor = location.hash.slice(1)
const linked = index.list.find((o) => o.s.id === anchor)
if (linked) frame = linked.start + Math.floor(linked.s.n / 2)
refresh(true)
fit()
window.addEventListener('hashchange', () => {
  const dest = index.list.find((o) => o.s.id === location.hash.slice(1))
  if (dest) {
    pause()
    jumpTo(dest.s, true)
  }
})
