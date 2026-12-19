import {
  Input,
  UrlSource,
  ALL_FORMATS,
  VideoSampleSink,
  Output,
  BufferTarget,
  Mp4OutputFormat,
  CanvasSource,
} from '/codec.js'
import { active, FPS, W, H, visibleScenes, tc } from './model.js'
import { compose, sourceKey, sampleTime, getImage, mediaURL, mediaKind } from './render.js'
import { loadComponents } from './components.js'

// The bundled face must be ready before drawing; headless pages do not load studio.css.
async function ensureFonts(scenes) {
  if (!scenes.some((s) => s.layers.some((l) => !l.hidden && l.font === 'Source Sans 3'))) return
  if (![...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Source Sans 3'))
    document.fonts.add(new FontFace('Source Sans 3', 'url(/src/source-sans-3.woff2)', { weight: '200 900' }))
  const fonts = await document.fonts.load('600 60px "Source Sans 3"')
  if (!fonts.length) throw Error('未加载 Source Sans 3 字体，请刷新编辑器后重试')
}

// Export at any frame rate: output frame k shows timeline position k × 30 / fps, so video, keyframes
// and fades are sampled at true time rather than repeated or dropped whole frames.
// Each distinct source timeline is decoded once, including grids cut from a single MP4.
export async function encode(project, selection, { height = 1080, fps = FPS } = {}, progress, signal) {
  const scenes = visibleScenes(selection)
  if (!scenes.length) throw Error('没有可导出的片段')
  await ensureFonts(scenes)
  await loadComponents({ scenes })
  if (!window.VideoEncoder || !window.VideoDecoder) throw Error('请用 Chrome 在本地地址打开，以启用视频编码')
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((height * W) / H / 2) * 2
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.scale(canvas.width / W, height / H)
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  })
  const track = new CanvasSource(canvas, {
    codec: 'avc',
    bitrate: Math.min(60e6, Math.round(canvas.width * height * fps * 0.26)),
    keyFrameInterval: 2,
  })
  output.addVideoTrack(track, { frameRate: fps })
  const assets = new Map(project.library.map((a) => [a.file, a]))
  const inputs = new Map(),
    images = new Map()
  // Output frames per scene, as positions in the scene's own (30 fps) frame time.
  const ratio = FPS / fps
  let base = 0
  const plans = scenes.map((s) => {
    const first = Math.ceil(base / ratio - 1e-6),
      last = Math.ceil((base + s.n) / ratio - 1e-6)
    const times = []
    for (let k = first; k < last; k++) times.push(Math.round((k * ratio - base) * 1e6) / 1e6)
    base += s.n
    return { s, times }
  })
  const total = plans.reduce((a, p) => a + p.times.length, 0)
  let frame = 0
  await output.start()
  try {
    for (const { s, times } of plans) {
      signal.throwIfAborted()
      const streams = new Map()
      for (const l of s.layers) {
        if (l.hidden) continue
        if (mediaKind(l) === 'image' && !images.has(l.file)) {
          const img = getImage(l.file)
          await img.decode()
          images.set(l.file, img)
        }
        if (mediaKind(l) !== 'video') continue
        const key = sourceKey(l)
        if (!inputs.has(l.file)) {
          const input = new Input({ source: new UrlSource(mediaURL(l.file)), formats: ALL_FORMATS })
          inputs.set(l.file, { input, sink: new VideoSampleSink(await input.getPrimaryVideoTrack()) })
        }
        if (!streams.has(key)) streams.set(key, { times: new Map(), sink: inputs.get(l.file).sink })
        const obj = streams.get(key)
        times.forEach((t, i) => active(l, t) && obj.times.set(i, sampleTime(l, t, assets.get(l.file))))
      }
      for (const obj of streams.values()) {
        const values = [...obj.times].sort((a, b) => a[0] - b[0]).map((pair) => pair[1])
        obj.iter = obj.sink.samplesAtTimestamps(values)
      }
      try {
        for (let i = 0; i < times.length; i++) {
          signal.throwIfAborted()
          const samples = new Map()
          try {
            for (const [key, obj] of streams) {
              if (!obj.times.has(i)) continue
              const { value } = await obj.iter.next()
              if (!value) throw Error('解码失败，片段 ' + s.id + ' 第 ' + Math.floor(times[i]) + ' 帧')
              samples.set(key, value)
            }
            compose(ctx, s.layers, times[i], (l) =>
              mediaKind(l) === 'video' ? samples.get(sourceKey(l)) : images.get(l.file),
            )
            await track.add(frame / fps, 1 / fps)
          } finally {
            for (const sample of samples.values()) sample.close()
          }
          if (++frame % 5 === 0 || frame === total) progress(frame, total, s.id)
        }
      } finally {
        for (const obj of streams.values()) await obj.iter.return()
      }
    }
    await output.finalize()
    return new Blob([output.target.buffer], { type: 'video/mp4' })
  } finally {
    if (output.state === 'started') await output.cancel()
    for (const o of inputs.values()) o.input.dispose()
  }
}

// Draw chosen frames of one scene exactly as the export would and lay them out as a labelled
// contact sheet (a single frame is returned unlabelled). Used by `vvs render` so agents can see.
// Marks are drawn on renders (solid on their own frame, dashed elsewhere) so an agent can check
// its edit against the spot the person pointed at.
function drawMarks(ctx, marks, t) {
  // Shapes first, then labels, so no outline crosses another mark's text.
  for (const m of marks) {
    ctx.save()
    ctx.globalAlpha = m.frame === t ? 1 : 0.55
    ctx.setLineDash(m.frame === t ? [] : [14, 10])
    for (const [color, width] of [['#ffffff', 9], ['#ff453a', 5]]) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      if (m.w != null) ctx.rect(m.x, m.y, m.w, m.h)
      else ctx.arc(m.x, m.y, 22, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }
  for (const m of marks) {
    ctx.save()
    ctx.globalAlpha = m.frame === t ? 1 : 0.7
    const label = m.id.slice(1) + (m.note ? ' ' + m.note : '')
    ctx.font = '700 30px ui-monospace, Menlo, "PingFang SC", sans-serif'
    const lx = m.w != null ? m.x : m.x + 30,
      ly = m.w != null ? Math.max(0, m.y - 44) : m.y - 20
    ctx.fillStyle = '#ff453a'
    ctx.fillRect(lx, ly, ctx.measureText(label).width + 20, 40)
    ctx.fillStyle = '#ffffff'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, lx + 10, ly + 21)
    ctx.restore()
  }
}

export async function renderSheet(project, sceneId, frames, height, global, marks = []) {
  const scene = project.scenes.find((s) => s.id === sceneId)
  if (!scene) throw Error('找不到片段 ' + sceneId)
  await ensureFonts([scene])
  await loadComponents({ scenes: [scene] })
  const assets = new Map(project.library.map((a) => [a.file, a]))
  const sinks = new Map(),
    images = new Map()
  const tiles = []
  try {
    for (const l of scene.layers)
      if (mediaKind(l) === 'image' && !l.hidden && !images.has(l.file)) {
        const img = getImage(l.file)
        await img.decode()
        images.set(l.file, img)
      }
    for (const t of frames) {
      const canvas = document.createElement('canvas')
      canvas.width = Math.round((height * W) / H)
      canvas.height = height
      const ctx = canvas.getContext('2d', { alpha: false })
      ctx.scale(height / H, height / H)
      const samples = new Map()
      try {
        for (const l of scene.layers) {
          if (mediaKind(l) !== 'video' || !active(l, t) || samples.has(sourceKey(l))) continue
          if (!sinks.has(l.file)) {
            const input = new Input({ source: new UrlSource(mediaURL(l.file)), formats: ALL_FORMATS })
            sinks.set(l.file, { input, sink: new VideoSampleSink(await input.getPrimaryVideoTrack()) })
          }
          const sample = await sinks.get(l.file).sink.getSample(sampleTime(l, t, assets.get(l.file)))
          if (!sample) throw Error('解码失败，片段 ' + scene.id + ' 第 ' + t + ' 帧，素材 ' + l.file)
          samples.set(sourceKey(l), sample)
        }
        compose(ctx, scene.layers, t, (l) => (mediaKind(l) === 'video' ? samples.get(sourceKey(l)) : images.get(l.file)))
        drawMarks(ctx, marks, t)
      } finally {
        for (const sample of samples.values()) sample.close()
      }
      tiles.push(canvas)
    }
  } finally {
    for (const o of sinks.values()) o.input.dispose()
  }
  if (tiles.length === 1) return tiles[0].toDataURL('image/png')
  const cols = Math.min(tiles.length, tiles.length <= 4 ? 2 : 3),
    rows = Math.ceil(tiles.length / cols)
  const tw = tiles[0].width,
    th = tiles[0].height,
    gap = 8,
    label = 26
  const sheet = document.createElement('canvas')
  sheet.width = cols * tw + (cols + 1) * gap
  sheet.height = rows * (th + label) + (rows + 1) * gap
  const ctx = sheet.getContext('2d')
  ctx.fillStyle = '#1f1f1f'
  ctx.fillRect(0, 0, sheet.width, sheet.height)
  ctx.font = '600 14px ui-monospace, Menlo, monospace'
  ctx.textBaseline = 'middle'
  tiles.forEach((tile, i) => {
    const x = gap + (i % cols) * (tw + gap),
      y = gap + Math.floor(i / cols) * (th + label + gap)
    ctx.fillStyle = '#cccccc'
    ctx.fillText(
      scene.id + '  第 ' + frames[i] + ' 帧' + (global == null ? '' : '  ' + tc(global + frames[i])),
      x + 2,
      y + label / 2,
    )
    ctx.drawImage(tile, x, y + label)
  })
  return sheet.toDataURL('image/png')
}
