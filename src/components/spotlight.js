// Dim the whole frame except this layer's box, to point the viewer at one subject.
// Use as studio:spotlight; move and resize the layer to move the light.
export const params = {
  dim: { type: 'number', default: 0.6, min: 0, max: 1, step: 0.05, label: '压暗' },
  shape: { type: 'select', options: ['ellipse', 'rect'], default: 'ellipse', label: '形状' },
  fadeIn: { type: 'number', default: 0.3, min: 0, step: 0.1, unit: '秒', label: '渐入' },
}
export function draw(ctx, { t, w, h, fps, props, box }) {
  const k = props.fadeIn > 0 ? Math.min(1, t / (props.fadeIn * fps)) : 1
  ctx.fillStyle = 'rgba(0, 0, 0, ' + props.dim * k + ')'
  ctx.beginPath()
  // A rectangle well beyond the frame, in the layer's own (translated, rotated) coordinates.
  ctx.rect(-box.width * 2, -box.height * 2, box.width * 5, box.height * 5)
  if (props.shape === 'rect') ctx.rect(0, 0, w, h)
  else ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
  ctx.fill('evenodd')
}
