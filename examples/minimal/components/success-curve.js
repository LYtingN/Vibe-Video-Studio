// A project component: a success-rate curve drawn progressively. Written like any canvas code,
// with one rule: the picture depends only on t and props, so every frame can be drawn on demand.
export const params = {
  values: { type: 'numbers', default: [0.2, 0.45, 0.7, 0.85, 0.95], label: '数据（0–1）' },
  color: { type: 'color', default: '#0078d4', label: '颜色' },
  duration: { type: 'number', default: 1.5, min: 0, step: 0.1, unit: '秒', label: '时长' },
  title: { type: 'text', default: 'Success rate', label: '标题' },
}
export function draw(ctx, { t, w, h, fps, props }) {
  const pad = 40,
    top = 56
  const k = props.duration > 0 ? Math.min(1, t / (props.duration * fps)) : 1
  const pts = props.values.map((v, i) => [
    pad + ((w - 2 * pad) * i) / Math.max(1, props.values.length - 1),
    h - pad - (h - pad - top) * v,
  ])
  ctx.fillStyle = '#101418'
  ctx.font = '600 30px "Source Sans 3", Arial, sans-serif'
  ctx.textBaseline = 'top'
  ctx.fillText(props.title, pad, 8)
  ctx.strokeStyle = '#c8ccd1'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(pad, top)
  ctx.lineTo(pad, h - pad)
  ctx.lineTo(w - pad, h - pad)
  ctx.stroke()
  // Reveal the polyline up to the fraction k of its length.
  const segs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]))
  let left = segs.reduce((a, b) => a + b, 0) * k
  ctx.strokeStyle = props.color
  ctx.lineWidth = 6
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(...pts[0])
  let end = pts[0]
  for (let i = 0; i < segs.length && left > 0; i++) {
    const r = Math.min(1, left / segs[i])
    end = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r]
    ctx.lineTo(...end)
    left -= segs[i]
  }
  ctx.stroke()
  ctx.fillStyle = props.color
  ctx.beginPath()
  ctx.arc(...end, 9, 0, Math.PI * 2)
  ctx.fill()
}
