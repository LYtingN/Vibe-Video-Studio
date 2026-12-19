import { active, at, clamp, W, H, FPS } from './model.js'
import { component } from './components.js'
export const mediaURL = (f) => '/media/' + f.split('/').map(encodeURIComponent).join('/')
// Which decoder a layer needs: video and image layers, and code layers that take a media file.
export const mediaKind = (l) =>
  l.type === 'video' || l.type === 'image'
    ? l.type
    : l.type === 'code' && l.file
      ? /\.(png|jpe?g|webp)$/i.test(l.file)
        ? 'image'
        : 'video'
      : null
export const sourceKey = (l) => l.file + '|' + (l.offset - l.in * l.speed) + '|' + l.speed
export const sampleTime = (l, t, a) =>
  clamp((l.offset + (t - l.in) * l.speed + 0.25) / FPS, 0.0001, (a.frames - 0.5) / FPS)

// Use the same crop and framing for HTMLVideoElement previews and decoded export samples.
function drawMedia(ctx, source, p) {
  const { w, h, crop, fit } = p
  const draw = (...args) => source.draw ? source.draw(ctx, ...args) : ctx.drawImage(source, ...args)
  if (p.type !== 'video' || (fit !== 'cover' && fit !== 'extend')) {
    return draw(...(crop || []), 0, 0, w, h)
  }
  const [sx, sy, sw, sh] = crop || [0, 0, source.videoWidth ?? source.displayWidth, source.videoHeight ?? source.displayHeight]
  if (fit === 'cover') {
    const scale = Math.max(w / sw, h / sh)
    const cw = w / scale, ch = h / scale
    return draw(sx + (sw - cw) / 2, sy + (sh - ch) / 2, cw, ch, 0, 0, w, h)
  }
  // Extend the outermost row or column of a plain backdrop, keeping the subject uncropped.
  const scale = Math.min(w / sw, h / sh)
  const dw = sw * scale, dh = sh * scale
  const x = (w - dw) / 2, y = (h - dh) / 2
  if (y > 0.01) {
    draw(sx, sy, sw, 1, 0, 0, w, y + 1)
    draw(sx, sy + sh - 1, sw, 1, 0, h - y - 1, w, y + 1)
  } else if (x > 0.01) {
    draw(sx, sy, 1, sh, 0, 0, x + 1, h)
    draw(sx + sw - 1, sy, 1, sh, w - x - 1, 0, x + 1, h)
  }
  draw(sx, sy, sw, sh, x, y, dw, dh)
}

// Keep affiliation numbers editable with their names, e.g. Name^{1,2,4}.
// Measure the smaller runs in the same font used for drawing, including commas.
function superscriptLine(ctx, line, size, font) {
  if (!line.includes('^{')) return null
  const parts = line.split(/\^\{(\d+(?:,\s*\d+)*)\}/)
  if (parts.length === 1) return null
  ctx.save()
  let width = 0
  const runs = parts.map((text, i) => {
    const raised = i % 2 === 1
    if (raised) width += size * 0.06
    const run = { text, x: width, y: raised ? -size * 0.34 : 0, font: font(size * (raised ? 0.64 : 1)) }
    ctx.font = run.font
    width += ctx.measureText(text).width
    return run
  })
  ctx.restore()
  return { runs, width }
}

// Reflow at word boundaries and find breaks with similar space widths across the paragraph.
// Keep explicit paragraphs, and let the final line of each one end at its natural width.
function justifiedLines(ctx, text, width, size, font) {
  const space = Math.max(0.01, ctx.measureText(' ').width)
  return text.split('\n').flatMap((paragraph) => {
    const words = paragraph.trim().replace(/\b(Dr\.|Prof\.|Ms\.|Mr\.|Mrs\.) +/g, '$1\u00a0').split(/[ \t]+/)
    const tokens = words.map((word) => superscriptLine(ctx, word, size, font) ?? {
      width: ctx.measureText(word).width,
      runs: [{ text: word, x: 0, y: 0, font: ctx.font }],
    })
    const n = tokens.length
    const best = new Array(n + 1)
    best[n] = { cost: 0 }
    for (let start = n - 1; start >= 0; start--) {
      let ink = 0
      for (let end = start + 1; end <= n; end++) {
        const gaps = end - start - 1
        ink += tokens[end - 1].width
        if (gaps && ink + gaps * space * 0.75 > width) break
        const available = gaps ? (width - ink) / gaps : space
        const gap = end === n ? Math.min(available, space) : available
        // A lone word on a non-final line leaves the entire remainder as one gap.
        const extra = !gaps && end !== n ? width - ink : gap - space
        const penalty = (extra / space) ** 2
        const orphan = end === n && start && ink < width * 0.25 ? 3 : 0
        const cost = best[end].cost + penalty + orphan
        if (!best[start] || cost < best[start].cost)
          best[start] = { end, gap, cost, width: ink + gaps * gap }
      }
    }
    const rows = []
    for (let i = 0; i < n; ) {
      const row = best[i], runs = []
      let x = 0
      while (i < row.end) {
        const word = tokens[i++]
        for (const run of word.runs) runs.push({ ...run, x: x + run.x })
        x += word.width + row.gap
      }
      rows.push({ runs, width: row.width })
    }
    return rows
  })
}

export function paint(ctx, l, t, source) {
  const p = at(l, t),
    { x, y, w, h } = p
  const a = p.fadeStart ?? p.in,
    b = p.fadeEnd ?? p.out
  const alpha =
    p.opacity * Math.min(1, p.fadeIn ? (t - a) / p.fadeIn : 1, p.fadeOut ? (b - 1 - t) / p.fadeOut : 1)
  if (alpha <= 0) return
  ctx.save()
  ctx.globalAlpha = clamp(alpha, 0, 1)
  ctx.translate(x + w / 2, y + h / 2)
  ctx.rotate((p.angle * Math.PI) / 180)
  ctx.translate(-w / 2, -h / 2)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.fillStyle = ctx.strokeStyle = p.color || '#fff'
  ctx.lineWidth = p.line || 5
  if (p.blend === 'multiply') ctx.globalCompositeOperation = 'multiply'
  if (p.type === 'text') {
    const justify = p.align === 'justify'
    const align = justify ? 'left' : p.align
    let lines = p.text.split('\n')
    if (p.tracking) ctx.letterSpacing = p.tracking + 'px'
    if (p.slant) {
      const shear = Math.tan((p.slant * Math.PI) / 180)
      ctx.transform(1, 0, -shear, 1, (shear * h) / 2, 0)
    }
    const lineHeight = justify || lines.length > 1 ? clamp(p.lineHeight ?? 1.2, 1, 3) : 1.2
    let size = Math.min(p.size, h / (lineHeight * lines.length))
    const font = (px) => p.weight + ' ' + px + 'px "' + p.font + '", "PingFang SC", sans-serif'
    ctx.font = font(size)
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    const px = align === 'left' ? 0 : align === 'right' ? w : w / 2
    const measure = (line) => superscriptLine(ctx, line, size, font)?.width ?? ctx.measureText(line).width
    // Fit the whole block by changing point size, never the glyph aspect ratio.
    if (justify) {
      const available = Math.max(1, w - (p.stroke || 0))
      const fit = (px) => {
        ctx.font = font(px)
        return justifiedLines(ctx, p.text, available, px, font)
      }
      const fits = (rows, px) => rows.length * lineHeight * px <= h && rows.every(r => r.width <= available + 0.01)
      lines = fit(size)
      if (!fits(lines, size)) {
        let low = 0, high = size
        for (let i = 0; i < 12; i++) {
          const mid = (low + high) / 2
          if (fits(fit(mid), mid)) low = mid
          else high = mid
        }
        size = Math.max(0.01, low)
        lines = fit(size)
      }
    } else if (p.naturalFit) {
      const widest = Math.max(...lines.map(measure))
      const available = Math.max(1, w - (p.stroke || 0))
      if (widest > available) {
        size *= available / widest
        ctx.font = font(size)
      }
    } else if (p.uniformFit) {
      const widest = Math.max(...lines.map(measure))
      if (widest > w) {
        ctx.translate(px, 0)
        ctx.scale(w / widest, 1)
        ctx.translate(-px, 0)
      }
    }
    const maxWidth = p.naturalFit || p.uniformFit ? undefined : w
    lines.forEach((line, i) => {
      const py = h / 2 + (i - (lines.length - 1) / 2) * size * lineHeight + 0.035 * size
      const layout = justify ? line : superscriptLine(ctx, line, size, font)
      if (p.gradient && line) {
        // Anchor the gradient to the line itself so editing the text or frame keeps both ends visible.
        const width = Math.min(layout?.width ?? ctx.measureText(line).width, maxWidth ?? Infinity)
        const cx = align === 'left' ? width / 2 : align === 'right' ? w - width / 2 : px
        const angle = ((p.gradientAngle ?? 0) * Math.PI) / 180
        const u = Math.cos(angle), v = Math.sin(angle)
        const radius = (Math.abs(u) * width + Math.abs(v) * size * 0.75) / 2
        const dx = u * radius, dy = v * radius
        const fill = ctx.createLinearGradient(cx - dx, py - dy, cx + dx, py + dy)
        for (const [offset, color] of p.gradient) fill.addColorStop(offset, color)
        ctx.fillStyle = fill
      }
      if (p.stroke) {
        ctx.strokeStyle = p.strokeColor || '#111111'
        ctx.lineWidth = p.stroke
      }
      if (layout) {
        ctx.save()
        ctx.translate(px, py)
        if (maxWidth !== undefined && layout.width > maxWidth) ctx.scale(maxWidth / layout.width, 1)
        const left = align === 'left' ? 0 : align === 'right' ? -layout.width : -layout.width / 2
        ctx.textAlign = 'left'
        for (const run of layout.runs) {
          if (!run.text) continue
          ctx.font = run.font
          if (p.stroke) ctx.strokeText(run.text, left + run.x, run.y)
          ctx.fillText(run.text, left + run.x, run.y)
        }
        ctx.restore()
        return
      }
      if (p.stroke) ctx.strokeText(line, px, py, maxWidth)
      ctx.fillText(line, px, py, maxWidth)
    })
  } else if (p.type === 'arrow') {
    const head = Math.min(w * 0.42, h * 1.1)
    ctx.beginPath()
    ctx.moveTo(0, h / 2)
    ctx.lineTo(w - head * 0.7, h / 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(w - head, 0)
    ctx.lineTo(w, h / 2)
    ctx.lineTo(w - head, h)
    ctx.fill()
  } else if (p.type === 'rect' || p.type === 'ellipse') {
    ctx.beginPath()
    if (p.type === 'ellipse') ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    else ctx.roundRect(0, 0, w, h, p.radius || 0)
    if (p.fill) ctx.fill()
    else ctx.stroke()
  } else if (p.type === 'code') {
    drawComponent(ctx, p, t, w, h, source)
  } else if (source) {
    const scale = ctx.canvas.width / W
    const filters = []
    if (p.blend === 'white') filters.push('brightness(0) invert(1)')
    if (p.blend === 'black') filters.push('brightness(0)')
    if (p.blend === 'reverse') {
      // Screen the inverted ink of a dark mark on white onto a dark background.
      ctx.globalCompositeOperation = 'screen'
      filters.push('grayscale(1) invert(1) brightness(1.1)')
    }
    if (p.type === 'image' && p.whiteOutline > 0) {
      const d = (p.whiteOutline * scale) / 2
      for (const x of [-d, d])
        for (const y of [-d, d]) filters.push(`drop-shadow(${x}px ${y}px 0 white)`)
    }
    if (p.blur > 0) filters.push(`blur(${p.blur * scale}px)`)
    if (filters.length) ctx.filter = filters.join(' ')
    drawMedia(ctx, source, p)
  }
  ctx.restore()
}
// A code layer runs its module's draw() inside the layer's box. Time is an input (t frames since the
// layer starts, possibly fractional), so any frame can be drawn in any order. Errors are drawn in
// place and logged, never thrown, so one broken component cannot stop playback or export.
const defaults = (params = {}) => Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.default]))
function drawComponent(ctx, p, t, w, h, source) {
  const entry = component(p.src)
  if (!entry) return
  let error = entry.error
  if (!error) {
    ctx.save()
    try {
      if (typeof entry.mod.draw !== 'function') throw Error('没有导出 draw()')
      const media = source?.toCanvasImageSource ? source.toCanvasImageSource() : source
      entry.mod.draw(ctx, {
        t: t - p.in,
        frame: t,
        fps: FPS,
        w,
        h,
        props: { ...defaults(entry.mod.params), ...p.props },
        source: media,
        box: { x: p.x, y: p.y, width: W, height: H },
      })
    } catch (e) {
      error = e.message
    } finally {
      ctx.restore()
    }
  }
  if (!error) return
  console.error('[组件] ' + p.src + '：' + error)
  ctx.fillStyle = 'rgba(200, 30, 30, 0.75)'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#fff'
  ctx.font = '600 28px ui-monospace, Menlo, monospace'
  ctx.textBaseline = 'top'
  ctx.fillText(('组件出错 ' + p.src).slice(0, 60), 16, 16)
  ctx.font = '22px ui-monospace, Menlo, monospace'
  ctx.fillText(String(error).slice(0, 90), 16, 56)
}
export function compose(ctx, layers, t, get) {
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  for (const l of layers) if (active(l, t)) paint(ctx, l, t, get(l))
  ctx.restore()
}
const images = new Map()
export function getImage(file) {
  if (!images.has(file)) {
    const img = new Image()
    img.src = mediaURL(file)
    images.set(file, img)
  }
  return images.get(file)
}
// All tiles cut from the same source frame share one decoder.
export class Preview {
  constructor(canvas, onError) {
    this.ctx = canvas.getContext('2d', { alpha: false })
    this.videos = new Map()
    this.onError = onError
    this.listening = new WeakSet()
  }
  video(layer) {
    const key = sourceKey(layer)
    if (this.videos.has(key)) return this.videos.get(key)
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.dataset.file = layer.file
    v.addEventListener('error', () => {
      if (v.getAttribute('src')) this.onError('视频无法解码 ' + layer.file)
    })
    for (const event of ['loadedmetadata', 'loadeddata', 'canplay', 'seeked'])
      v.addEventListener(event, () => this.redraw())
    v.src = mediaURL(layer.file)
    this.videos.set(key, v)
    return v
  }
  // Seek a new source before the cut. Continuous shots reuse the playing video.
  prepare(scene, next, library) {
    for (const l of next.layers)
      if (!l.hidden && mediaKind(l) === 'image' && l.in < FPS) getImage(l.file)
    const first = next.layers.find((l) => mediaKind(l) === 'video' && active(l, 0))
    if (!first) return
    const continuous = scene.layers.some(
      (l) => mediaKind(l) === 'video' && active(l, scene.n - 1) &&
        l.file === first.file && l.offset + (scene.n - l.in) * l.speed === first.offset,
    )
    if (continuous) return
    const v = this.video(first)
    this.prepared = v
    const target = sampleTime(first, 0, library.find((a) => a.file === first.file))
    if (v.paused && !v.seeking && Math.abs(v.currentTime - target) > 0.002) v.currentTime = target
  }
  update(layers, t, library, playing, rate) {
    const current = new Set(),
      sources = new Map()
    let waiting = false
    for (const l of layers) {
      if (playing && mediaKind(l) === 'image' && !l.hidden && t < l.in && l.in - t <= FPS * rate)
        getImage(l.file)
      if (!active(l, t)) continue
      if (mediaKind(l) === 'image') {
        const img = getImage(l.file)
        if (img.complete && img.naturalWidth) sources.set(l, img)
        else if (!this.listening.has(img)) {
          this.listening.add(img)
          img
            .decode()
            .then(() => this.redraw())
            .catch(() => this.onError('图片无法读取 ' + l.file))
        }
      }
      if (mediaKind(l) !== 'video') continue
      const key = sourceKey(l)
      if (current.has(key)) {
        sources.set(l, this.videos.get(key))
        continue
      }
      current.add(key)
      const target = sampleTime(l, t, library.find((a) => a.file === l.file))
      if (!this.videos.has(key)) {
        // A file may have several cached positions after a cut. Keep the closest decoder.
        const matched = [...this.videos]
          .filter(([k, v]) =>
            !current.has(k) &&
            v.dataset.file === l.file &&
            !layers.some((o) => mediaKind(o) === 'video' && active(o, t) && sourceKey(o) === k),
          )
          .sort(([, a], [, b]) => Math.abs(a.currentTime - target) - Math.abs(b.currentTime - target))[0]
        if (matched) {
          this.videos.delete(matched[0])
          this.videos.set(key, matched[1])
        }
      }
      const v = this.video(l)
      const canPlay = playing && l.speed * rate >= 0.1 && l.speed * rate <= 8 && target < v.duration - 0.03
      if (!canPlay && !v.paused) v.pause()
      // A seek flushes decoded frames. Don't restart one on every animation tick
      // while native playback is catching up after a cut.
      const tolerance = canPlay ? 0.16 * l.speed * rate : 0.002
      if (v.readyState >= 1 && !(canPlay && v.seeking) && Math.abs(v.currentTime - target) > tolerance)
        v.currentTime = target
      if (canPlay && v.playbackRate !== l.speed * rate) v.playbackRate = l.speed * rate
      if (canPlay && v.paused && v.readyState >= 2) v.play().catch(() => {})
      if (v.readyState < 2 || (!playing && v.seeking)) waiting = true
      sources.set(l, v)
    }
    for (const [k, v] of this.videos)
      if (!current.has(k)) {
        v.pause()
        if (this.videos.size > 5 && this.prepared !== v) {
          this.videos.delete(k)
          v.removeAttribute('src')
          v.load()
        }
      }
    this.prepared = null
    if (!waiting) compose(this.ctx, layers, t, (l) => sources.get(l))
  }
  stop() {
    for (const v of this.videos.values()) v.pause()
  }
}
