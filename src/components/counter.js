// A number that counts up to a result, e.g. a success rate. Use as studio:counter.
export const params = {
  from: { type: 'number', default: 0, label: '起始值' },
  to: { type: 'number', default: 95, label: '目标值' },
  duration: { type: 'number', default: 1, min: 0, step: 0.1, unit: '秒', label: '时长' },
  decimals: { type: 'number', default: 0, min: 0, max: 4, step: 1, label: '小数位' },
  prefix: { type: 'text', default: '', label: '前缀' },
  suffix: { type: 'text', default: '%', label: '后缀' },
  color: { type: 'color', default: '#ffffff', label: '颜色' },
}
export function draw(ctx, { t, w, h, fps, props }) {
  const k = props.duration > 0 ? Math.min(1, t / (props.duration * fps)) : 1
  const value = props.from + (props.to - props.from) * (1 - (1 - k) ** 3)
  const text = props.prefix + value.toFixed(props.decimals) + props.suffix
  let size = h * 0.82
  ctx.font = '700 ' + size + 'px "Source Sans 3", Arial, sans-serif'
  const width = ctx.measureText(text).width
  if (width > w) ctx.font = '700 ' + (size *= w / width) + 'px "Source Sans 3", Arial, sans-serif'
  ctx.fillStyle = props.color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, w / 2, h / 2)
}
