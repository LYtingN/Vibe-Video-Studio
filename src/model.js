export const W = 1920,
  H = 1080,
  FPS = 30
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export const uid = () => crypto.randomUUID().slice(0, 12)
export const pad = (x) => String(x).padStart(2, '0')
export const tc = (f) => pad(Math.floor(f / 1800)) + ':' + pad(Math.floor(f / 30) % 60) + ':' + pad(f % 30)
// Parse a typed time into a frame number. Accepts 分:秒:帧 (00:10:00), 分:秒 (1:10), seconds (10, 2.5),
// units (10s, 300f, 1分10秒5帧) and offsets from `from` (+15f, -1s). Returns NaN when unreadable.
export function parseTime(raw, from = 0) {
  let s = String(raw).trim().replace(/：/g, ':').replace(/\s+/g, '')
  const sign = /^[+-]/.test(s) ? (s[0] === '-' ? -1 : 1) : 0
  if (sign) s = s.slice(1)
  let f = NaN
  const units = s.match(/^(?:(\d+(?:\.\d+)?)(?:m|分))?(?:(\d+(?:\.\d+)?)(?:s|秒))?(?:(\d+)(?:f|帧))?$/)
  if (s && units) f = (+units[1] || 0) * 60 * FPS + (+units[2] || 0) * FPS + (+units[3] || 0)
  else if (/^\d+(\.\d+)?$/.test(s)) f = +s * FPS
  else if (/^\d+:\d+(:\d+)?$/.test(s)) {
    const [m, sec, fr = 0] = s.split(':').map(Number)
    f = m * 60 * FPS + sec * FPS + fr
  }
  f = Math.round(f)
  return sign ? from + sign * f : f
}
// Split one layer at scene frame t into two adjacent layers. Keyframes stay in scene time,
// so both halves keep the same motion; the fade in stays with the first half, the fade out with the second.
export function splitLayer(l, t) {
  if (!(t > l.in && t < l.out)) return null
  const a = structuredClone(l),
    b = structuredClone(l)
  a.out = t
  a.fadeStart = l.fadeStart ?? l.in
  delete a.fadeOut
  b.in = t
  b.fadeEnd = l.fadeEnd ?? l.out
  delete b.fadeIn
  b.id = uid()
  b.name = l.name + ' · 后段'
  if (l.offset != null) b.offset = l.offset + (t - l.in) * l.speed
  return [a, b]
}
// Speed changes. In 'range' mode a layer keeps the source frames it shows, so its length changes and
// the keyframes inside it stretch along; in 'length' mode it keeps its length and shows more or less
// of the source. stretchLayer() sets the length directly (dragging the end) from a saved base state.
const SPEED = [0.05, 16]
function scaleKeys(keys, start, from, to) {
  if (!keys) return keys
  const seen = new Set()
  return keys
    .map((k) => (k.t >= start && k.t <= start + from ? { ...k, t: start + Math.round(((k.t - start) * to) / from) } : k))
    .filter((k) => !seen.has(k.t) && seen.add(k.t))
}
export function setSpeed(l, speed, mode = 'range') {
  speed = Math.round(clamp(speed, ...SPEED) * 1000) / 1000
  if (mode === 'range') {
    const old = l.out - l.in,
      n = Math.max(1, Math.round((old * l.speed) / speed))
    l.keys = scaleKeys(l.keys, l.in, old, n)
    l.out = l.in + n
    delete l.fadeEnd
  }
  l.speed = speed
  return l
}
export function stretchLayer(l, base, out) {
  const old = base.out - base.in
  const min = Math.ceil((old * base.speed) / SPEED[1]),
    max = Math.floor((old * base.speed) / SPEED[0])
  const n = clamp(out - base.in, Math.max(1, min), max)
  l.out = base.in + n
  l.speed = Math.round(((base.speed * old) / n) * 1000) / 1000
  l.keys = scaleKeys(base.keys, base.in, old, n)
  delete l.fadeEnd
  return l
}
// Speed up or slow down a whole scene, like changing a clip's speed in an editor: its length, every
// layer's timing, keyframes and fades scale together, and media play faster or slower so each frame
// still shows the same moment. scene.speed records the speed relative to the original scene.
export function setSceneSpeed(s, speed) {
  speed = Math.round(clamp(speed, ...SPEED) * 1000) / 1000
  const f = speed / (s.speed || 1)
  if (f === 1) return s
  const scale = (t) => Math.round(t / f)
  const n = Math.max(1, scale(s.n))
  for (const l of s.layers) {
    l.in = Math.min(scale(l.in), n - 1)
    l.out = clamp(scale(l.out), l.in + 1, n)
    if (l.keys) {
      const seen = new Set()
      l.keys = l.keys.map((k) => ({ ...k, t: scale(k.t) })).filter((k) => !seen.has(k.t) && seen.add(k.t))
    }
    for (const k of ['fadeIn', 'fadeOut']) if (l[k]) l[k] = Math.max(1, scale(l[k]))
    for (const k of ['fadeStart', 'fadeEnd']) if (l[k] != null) l[k] = scale(l[k])
    if (l.speed != null) l.speed = Math.round(l.speed * f * 1000) / 1000
  }
  s.n = n
  if (speed === 1) delete s.speed
  else s.speed = speed
  return s
}
export const visibleScenes = (scenes) => scenes.filter((s) => !s.hidden)
export function indexScenes(project) {
  let total = 0
  const list = visibleScenes(project.scenes).map((s) => {
    const start = total
    total += s.n
    return { s, start, end: total }
  })
  return { total, list }
}
export const transformKeys = ['x', 'y', 'w', 'h', 'angle', 'opacity']
export const transform = (l) => Object.fromEntries(transformKeys.map((k) => [k, l[k]]))
export const active = (l, t) => !l.hidden && l.in <= t && t < l.out
export function at(l, t) {
  if (!l.keys?.length) return { ...l }
  const a = l.keys.findLast((k) => k.t <= t) || l.keys[0],
    b = l.keys.find((k) => k.t >= t) || l.keys.at(-1)
  const r = (t - a.t) / (b.t - a.t || 1)
  const p = { ...l }
  for (const k of transformKeys) p[k] = a[k] + (b[k] - a[k]) * r
  return p
}
export function setKey(l, t, values) {
  l.keys ??= []
  const key = { ...transform(at(l, t)), ...values, t }
  l.keys = l.keys
    .filter((k) => k.t !== t)
    .concat(key)
    .sort((a, b) => a.t - b.t)
}
export function change(l, t, values) {
  if (l.keys?.length) setKey(l, t, values)
  else Object.assign(l, values)
}
export function cutLayer(l, from, to) {
  const copy = structuredClone(l)
  copy.in = Math.max(l.in, from) - from
  copy.out = Math.min(l.out, to) - from
  if (copy.out <= copy.in) return null
  if (l.offset != null) copy.offset += Math.max(0, from - l.in) * l.speed
  if (copy.keys) copy.keys.forEach((k) => (k.t -= from))
  copy.fadeStart = (l.fadeStart ?? l.in) - from
  copy.fadeEnd = (l.fadeEnd ?? l.out) - from
  return copy
}
export function validate(p) {
  // `where` names the object being checked so agents can locate the bad field.
  let where = '工程'
  const reject = () => {
    throw Error('工程格式或图层参数有误：' + where)
  }
  if (
    !p ||
    p.version !== 1 ||
    p.width !== W ||
    p.height !== H ||
    p.fps !== FPS ||
    !Array.isArray(p.scenes) ||
    !p.scenes.some((s) => s && !s.hidden) ||
    !Array.isArray(p.library)
  )
    reject()
  if (typeof p.name !== 'string' || typeof p.chapters !== 'object' || !p.chapters) reject()
  const ids = new Set()
  const checkID = (id) => {
    if (typeof id !== 'string' || !/^[\w.-]+$/.test(id) || ids.has(id)) reject()
    ids.add(id)
  }
  for (const a of p.library) {
    where = '素材 ' + a?.file
    if (
      !['video', 'image'].includes(a.type) ||
      !(a.w > 0 && a.h > 0) ||
      typeof a.file !== 'string' ||
      a.file.includes('..') ||
      a.file.startsWith('/') ||
      (a.type === 'video' && !(a.frames > 0)) ||
      (a.generated != null && typeof a.generated.by !== 'string')
    )
      reject()
  }
  where = 'reference'
  if (p.reference !== undefined && !p.library.some((a) => a.file === p.reference && a.type === 'video')) reject()
  const validGeom = (l) => transformKeys.every((k) => Number.isFinite(l[k])) && l.w > 0 && l.h > 0
  for (const s of p.scenes) {
    where = '片段 ' + s?.id
    checkID(s.id)
    if (
      typeof s.name !== 'string' ||
      (s.hidden !== undefined && typeof s.hidden !== 'boolean') ||
      typeof s.chapter !== 'string' ||
      typeof p.chapters[s.chapter] !== 'string' ||
      (s.ref !== undefined && !(Number.isInteger(s.ref) && s.ref >= 0)) ||
      (s.speed !== undefined && !(s.speed > 0 && Number.isFinite(s.speed)))
    )
      reject()
    if (!(Number.isInteger(s.n) && s.n > 0) || !Array.isArray(s.layers)) reject()
    for (const l of s.layers) {
      where = '图层 ' + s.id + '/' + l?.id
      checkID(l.id)
      if (
        !['video', 'image', 'text', 'arrow', 'rect', 'ellipse', 'code'].includes(l.type) ||
        !validGeom(l) ||
        !Number.isInteger(l.in) ||
        !Number.isInteger(l.out) ||
        l.in < 0 ||
        l.out <= l.in ||
        l.out > s.n
      )
        reject()
      if (
        ['video', 'image'].includes(l.type) &&
        !p.library.some((a) => a.file === l.file && a.type === l.type)
      )
        reject()
      // Code layers name a module (components/… in the project or studio:… built in) and may take a
      // media file as their source, timed like a video layer.
      if (
        l.type === 'code' &&
        (typeof l.src !== 'string' ||
          !/^(studio:[\w-]+|components\/[\w./-]+\.m?js)$/.test(l.src) ||
          l.src.includes('..') ||
          (l.props != null && (typeof l.props !== 'object' || Array.isArray(l.props))) ||
          (l.file != null && !p.library.some((a) => a.file === l.file)))
      )
        reject()
      const timed = l.type === 'video' || (l.type === 'code' && p.library.find((a) => a.file === l.file)?.type === 'video')
      if (timed && !(l.speed > 0 && Number.isFinite(l.speed) && Number.isFinite(l.offset))) reject()
      if (
        l.crop &&
        (!Array.isArray(l.crop) ||
          l.crop.length !== 4 ||
          !l.crop.every(Number.isFinite) ||
          l.crop[2] <= 0 ||
          l.crop[3] <= 0)
      )
        reject()
      if (l.type === 'text' && !(typeof l.text === 'string' && l.size > 0)) reject()
      if (l.gradient != null && (
        !Array.isArray(l.gradient) || l.gradient.length < 2 ||
        !Number.isFinite(l.gradientAngle ?? 0) ||
        !l.gradient.every((stop) => Array.isArray(stop) && Number.isFinite(stop[0]) &&
          stop[0] >= 0 && stop[0] <= 1 && /^#[0-9a-f]{6}$/i.test(stop[1]))
      )) reject()
      if (l.keys && !(Array.isArray(l.keys) && l.keys.every((k) => validGeom(k) && Number.isInteger(k.t))))
        reject()
    }
  }
  return p
}

// What changed between two versions of a project, as readable lines keyed by scene and layer id.
export function diffProjects(a, b) {
  const out = [],
    same = (x, y) => JSON.stringify(x) === JSON.stringify(y)
  const show = (v) =>
    v === undefined ? '无' : typeof v === 'object' && v ? (Array.isArray(v) ? '[' + v.length + ' 项]' : '{…}') : String(v).slice(0, 40)
  const fields = (x, y, skip = []) =>
    [...new Set([...Object.keys(x), ...Object.keys(y)])]
      .filter((k) => !skip.includes(k) && !same(x[k], y[k]))
      .map((k) => k + ' ' + show(x[k]) + ' → ' + show(y[k]))
  const top = fields(a, b, ['scenes', 'library', 'chapters'])
  if (top.length) out.push('工程：' + top.join('，'))
  const files = (p) => new Set(p.library.map((x) => x.file))
  for (const f of files(b)) if (!files(a).has(f)) out.push('新增素材 ' + f)
  for (const f of files(a)) if (!files(b).has(f)) out.push('移除素材 ' + f)
  if (!same(a.chapters, b.chapters)) out.push('章节有修改')
  const as = new Map(a.scenes.map((s) => [s.id, s])),
    bs = new Map(b.scenes.map((s) => [s.id, s]))
  for (const [id, s] of bs) if (!as.has(id)) out.push('新增片段 ' + id + ' ' + s.name)
  for (const [id, s] of as) if (!bs.has(id)) out.push('删除片段 ' + id + ' ' + s.name)
  const order = (p, keep) => p.scenes.map((s) => s.id).filter((id) => keep.has(id))
  if (!same(order(a, bs), order(b, as))) out.push('片段顺序有调整')
  for (const [id, sb] of bs) {
    const sa = as.get(id)
    if (!sa) continue
    const changed = fields(sa, sb, ['layers'])
    if (changed.length) out.push(id + '：' + changed.join('，'))
    const la = new Map(sa.layers.map((l) => [l.id, l])),
      lb = new Map(sb.layers.map((l) => [l.id, l]))
    for (const [lid, l] of lb) if (!la.has(lid)) out.push(id + ' / 新增图层 ' + l.name)
    for (const [lid, l] of la) if (!lb.has(lid)) out.push(id + ' / 删除图层 ' + l.name)
    for (const [lid, l] of lb) {
      const old = la.get(lid)
      const changes = old && fields(old, l)
      if (changes?.length) out.push(id + ' / ' + l.name + '：' + changes.join('，'))
    }
  }
  return out
}
