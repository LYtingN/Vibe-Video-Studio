// An effect on a media source: set `file` (and offset/speed for video) on the layer, as for a
// video layer, and the frame arrives as `source`. Use as studio:adjust.
export const params = {
  brightness: { type: 'number', default: 1, min: 0, max: 3, step: 0.05, label: '亮度' },
  contrast: { type: 'number', default: 1, min: 0, max: 3, step: 0.05, label: '对比度' },
  saturate: { type: 'number', default: 1, min: 0, max: 3, step: 0.05, label: '饱和度' },
  grayscale: { type: 'number', default: 0, min: 0, max: 1, step: 0.05, label: '去色' },
  hue: { type: 'number', default: 0, min: -180, max: 180, step: 1, unit: '°', label: '色相' },
  blur: { type: 'number', default: 0, min: 0, max: 60, step: 0.5, unit: 'px', label: '模糊' },
}
export function draw(ctx, { w, h, props: p, source }) {
  if (!source) throw Error('需要在图层上设置 file（视频或图片素材）')
  const m = ctx.getTransform(),
    scale = Math.hypot(m.a, m.b)
  ctx.filter =
    `brightness(${p.brightness}) contrast(${p.contrast}) saturate(${p.saturate}) ` +
    `grayscale(${p.grayscale}) hue-rotate(${p.hue}deg) blur(${p.blur * scale}px)`
  ctx.drawImage(source, 0, 0, w, h)
}
