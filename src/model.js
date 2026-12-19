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
  if (l.type === 'video') b.offset = l.offset + (t - l.in) * l.speed
  return [a, b]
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
  if (l.type === 'video') copy.offset += Math.max(0, from - l.in) * l.speed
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
      (a.type === 'video' && !(a.frames > 0))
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
      (s.ref !== undefined && !(Number.isInteger(s.ref) && s.ref >= 0))
    )
      reject()
    if (!(Number.isInteger(s.n) && s.n > 0) || !Array.isArray(s.layers)) reject()
    for (const l of s.layers) {
      where = '图层 ' + s.id + '/' + l?.id
      checkID(l.id)
      if (
        !['video', 'image', 'text', 'arrow', 'rect', 'ellipse'].includes(l.type) ||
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
      if (l.type === 'video' && !(l.speed > 0 && Number.isFinite(l.speed) && Number.isFinite(l.offset)))
        reject()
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
