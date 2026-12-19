import { at, tc, clamp, visibleScenes } from './model.js'
import { mediaURL } from './render.js'
import { component } from './components.js'
export const $ = (s) => document.querySelector(s)
// Layers selected together with the primary selection (Shift or ⌘/Ctrl click), and per-viewer
// editing preferences. app.js owns the logic; the views here only read them.
export const picked = new Set()
export const prefs = { speedMode: 'range' }
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const icon = (n) => '<svg class="icon" aria-hidden="true"><use href="/src/icons.svg#' + n + '"/></svg>'
export const btn = (action, i, title, label = '', extra = '') =>
  '<button data-do="' +
  action +
  '" title="' +
  esc(title) +
  '" ' +
  (label ? '' : 'data-compact') +
  ' ' +
  extra +
  '>' +
  icon(i) +
  esc(label) +
  '</button>'
export const names = {
  video: '视频',
  image: '图片',
  text: '文字',
  arrow: '箭头',
  rect: '矩形',
  ellipse: '椭圆',
  code: '代码组件',
}
export const icons = {
  video: 'film',
  image: 'image',
  text: 'type',
  arrow: 'move-up-right',
  rect: 'square',
  ellipse: 'circle',
  code: 'code',
}
export function decorate() {
  document.querySelectorAll('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)))
  document.querySelectorAll('button[data-icon]').forEach((b) => {
    if (!b.textContent.trim()) b.dataset.compact = ''
    b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon))
  })
}
export function library(project, s, selected, tab, query, folded) {
  let html = ''
  const includes = (str) => str.toLowerCase().includes(query.toLowerCase())
  $('#count').textContent = visibleScenes(project.scenes).length
  $('#query').placeholder = { scenes: '搜索片段或编号', media: '搜索素材', layers: '搜索当前图层' }[tab]
  $('[data-do=fold]').hidden = tab !== 'scenes'
  document
    .querySelectorAll('[data-tab]')
    .forEach((el) => el.classList.toggle('chosen', el.dataset.tab === tab))
  if (tab === 'scenes') {
    let ch = ''
    for (const item of project.scenes) {
      if (!includes(item.id + ' ' + item.name + ' ' + item.desc + ' ' + project.chapters[item.chapter]))
        continue
      if (ch !== item.chapter) {
        ch = item.chapter
        html +=
          '<button class="chapter" data-ch="' +
          esc(ch) +
          '">' +
          icon(folded.has(ch) ? 'chevron-right' : 'chevron-down') +
          '<span>' +
          esc(ch) +
          '</span>' +
          esc(project.chapters[ch]) +
          '</button>'
      }
      if (folded.has(ch)) continue
      if (item.hidden) {
        html +=
          '<button class="scene muted-scene" data-do="restoreScene" data-for="' + item.id +
          '" title="恢复片段 ' + item.id + '">' + icon('eye-off') +
          '<div><b>' + esc(item.name) + '</b><small>' + item.id +
          '<em>·</em>已隐藏</small></div><span>恢复</span></button>'
        continue
      }
      html +=
        '<button class="scene ' +
        (item === s ? 'selected' : '') +
        '" data-scene="' +
        item.id +
        '">' +
        (item.thumb
          ? '<img src="/thumbs/' + encodeURIComponent(item.thumb) + '" loading="lazy">'
          : icon('film')) +
        '<div><b>' +
        esc(item.name) +
        '</b><small>' +
        item.id +
        '<em>·</em>' +
        (item.n / 30).toFixed(2) +
        ' s</small></div>' +
        (item.speed && item.speed !== 1 ? '<i class="rebuilt">' + item.speed + '×</i>' : '') +
        '</button>'
    }
  } else if (tab === 'layers') {
    html +=
      '<div class="listhead">' + esc(s.id + '  ' + s.name) + '<span>' + s.layers.length + ' 层</span></div>'
    for (const l of [...s.layers].reverse()) {
      if (!includes(l.name + ' ' + (l.text || ''))) continue
      html +=
        '<div class="layeritem ' +
        (l.id === selected || picked.has(l.id) ? 'selected' : '') +
        ' ' +
        (l.hidden ? 'off' : '') +
        '" data-layer="' +
        l.id +
        '">' +
        icon(icons[l.type]) +
        '<span>' +
        esc(l.name) +
        '</span>' +
        layerToggles(l) +
        '</div>'
    }
    if (!s.layers.length) html += '<p>用画布上方的工具添加图层</p>'
  } else {
    html +=
      '<button class="import" data-do="import">' + icon('plus') + '导入本地素材</button><div class="assets">'
    for (const [idx, a] of project.library.entries()) {
      if (!includes(a.file)) continue
      const src = a.thumb ? '/thumbs/' + encodeURIComponent(a.thumb) : mediaURL(a.file)
      html +=
        '<div class="asset" title="' +
        esc(a.file) +
        '" data-asset="' +
        idx +
        '" draggable="true"><div>' +
        (a.type === 'video' && !a.thumb
          ? '<video src="' + src + '#t=0.1" muted preload="metadata"></video>'
          : '<img src="' + src + '" class="' + a.type + '" loading="lazy">') +
        (a.frames ? '<small>' + (a.frames / 30).toFixed(1) + 's</small>' : '') +
        '</div><span>' +
        esc(a.file.split('/').pop()) +
        '</span></div>'
    }
    html += '</div>'
  }
  $('#list').innerHTML = html || '<p>没有匹配项</p>'
}
export function layerToggles(l) {
  return (
    btn(
      'lock',
      l.locked ? 'lock-keyhole' : 'lock-keyhole-open',
      l.locked ? '解锁' : '锁定',
      '',
      'data-for="' + l.id + '"',
    ) + btn('eye', l.hidden ? 'eye-off' : 'eye', l.hidden ? '显示' : '隐藏', '', 'data-for="' + l.id + '"')
  )
}
const rounded = (x) => Math.round(x * 100) / 100
const num = (key, label, value, min = -20000, max = 20000, step = 1, suffix = '') =>
  '<label class="num"><span>' +
  label +
  '</span><input type="number" data-prop="' +
  key +
  '" min="' +
  min +
  '" max="' +
  max +
  '" step="' +
  step +
  '" value="' +
  rounded(value) +
  '"><small>' +
  suffix +
  '</small></label>'
const row = (...items) => '<div class="row">' + items.join('') + '</div>'
const group = (name, content, right = '') =>
  '<section class="group"><h4>' + name + '<span>' + right + '</span></h4>' + content + '</section>'
const dropdown = (key, val, opts) =>
  '<select data-prop="' +
  key +
  '">' +
  opts
    .map(
      (opt) =>
        '<option value="' + opt[0] + '" ' + (val == opt[0] ? 'selected' : '') + '>' + opt[1] + '</option>',
    )
    .join('') +
  '</select>'
const color = (key, label, val) =>
  '<label class="color"><input type="color" data-prop="' +
  key +
  '" value="' +
  esc(val) +
  '">' +
  label +
  '</label>'
// Speed: a field, presets, and whether a change keeps the source range (length follows) or the length.
// In the timeline, ⌥/Alt-dragging the clip's end stretches it to a new speed.
const speedControls = (l) =>
  row(
    num('speed', '倍速', l.speed, 0.05, 16, 0.05, '×'),
    '<span class="hint">' + (l.out - l.in) + ' 帧 · 源 ' + Math.round((l.out - l.in) * l.speed) + ' 帧</span>',
  ) +
  '<div class="row presets">' +
  [0.25, 0.5, 1, 1.5, 2, 4]
    .map((v) => '<button data-do="setSpeed" data-v="' + v + '"' + (v === l.speed ? ' class="active"' : '') + '>' + v + '×</button>')
    .join('') +
  '</div>' +
  row(
    '<select id="speedMode" title="改倍速时保持什么不变">' +
      [
        ['range', '改倍速时长度跟着变（保持素材范围）'],
        ['length', '改倍速时长度不变（播放更多或更少素材）'],
      ]
        .map(([v, label]) => '<option value="' + v + '"' + (prefs.speedMode === v ? ' selected' : '') + '>' + label + '</option>')
        .join('') +
      '</select>',
  )
// A code layer's fields come from its module's `params`; values live in layer.props.
const field = (key, label, control) =>
  '<label class="field"><span>' + esc(label) + '</span>' + control + '</label>'
function componentGroup(l, project) {
  const entry = component(l.src)
  const params = entry?.mod?.params || {}
  const value = (k) => l.props?.[k] ?? params[k].default
  const input = (k, spec) => {
    const key = 'param:' + k,
      label = spec.label || k,
      v = value(k)
    if (spec.type === 'number')
      return num(key, label, v ?? 0, spec.min ?? -1e6, spec.max ?? 1e6, spec.step ?? 'any', spec.unit || '')
    if (spec.type === 'color') return color(key, label, v || '#ffffff')
    if (spec.type === 'select') return field(key, label, dropdown(key, v, spec.options.map((o) => [o, o])))
    if (spec.type === 'boolean')
      return field(key, label, dropdown(key, String(!!v), [['true', '开'], ['false', '关']]))
    const text = Array.isArray(v) ? v.join(', ') : v ?? ''
    return field(key, label, '<input data-prop="' + key + '" spellcheck="false" value="' + esc(text) + '">')
  }
  const a = l.file && project.library.find((x) => x.file === l.file)
  return group(
    '组件',
    '<div class="source">' +
      esc(l.src) +
      '</div>' +
      (!entry ? '<p>组件加载中…</p>' : entry.error ? '<p class="error">' + esc(entry.error) + '</p>' : '') +
      Object.entries(params)
        .map(([k, spec]) => row(input(k, spec)))
        .join('') +
      (a
        ? '<div class="source">' +
          esc(l.file) +
          '</div>' +
          (a.type === 'video' ? row(num('offset', '入点', l.offset, 0, a.frames - 1, 0.1, '帧')) + speedControls(l) : '')
        : ''),
    Object.keys(params).length + ' 个参数',
  )
}
export function inspector(s, l, t, project, start, index, count) {
  const el = $('#inspector')
  const pos = el.scrollTop
  let html =
    '<div class="inshead"><strong>' + icon('sliders-horizontal') + '属性</strong><div class="spacer"></div>'
  html +=
    '<button data-do="sceneProps" class="' +
    (!l ? 'active' : '') +
    '">片段</button><button data-do="layerProps" class="' +
    (l ? 'active' : '') +
    '" ' +
    (!s.layers.length ? 'disabled' : '') +
    '>图层</button></div>'
  if (!l) {
    html += group(
      '片段信息',
      '<input data-prop="sceneName" value="' +
        esc(s.name) +
        '" maxlength="90">' +
        row(
          num('duration', '时长', s.n, 1, 108000, 1, '帧'),
          '<code>' + (s.n / 30).toFixed(2) + ' 秒</code>',
        ) +
        '<p>' +
        tc(start) +
        ' — ' +
        tc(start + s.n) +
        '</p>',
      '<span class="tag">' + s.id + '</span>',
    )
    // The whole scene as one clip: speed scales its length, every layer's timing and keyframes.
    const speed = s.speed || 1
    html += group(
      '倍速',
      row(
        num('sceneSpeed', '倍速', speed, 0.05, 16, 0.05, '×'),
        '<span class="hint">原长 ' + Math.round(s.n * speed) + ' 帧</span>',
      ) +
        '<div class="row presets">' +
        [0.25, 0.5, 1, 1.5, 2, 4]
          .map((v) => '<button data-do="sceneSpeed" data-v="' + v + '"' + (v === speed ? ' class="active"' : '') + '>' + v + '×</button>')
          .join('') +
        '</div><p>整段加速或减速：片段长度、所有图层的时间、关键帧和淡入淡出一起缩放，视频按同样比例变速。</p>',
      speed === 1 ? '' : '相对原片',
    )
    html += group(
      '片段顺序',
      row(
        btn('earlier', 'arrow-left', '前移一段', '前移', index === 0 ? 'disabled' : ''),
        btn(
          'later',
          'arrow-right',
          '后移一段',
          '后移',
          index === count - 1 ? 'disabled' : '',
        ),
      ) +
        row(btn('copy', 'copy', '复制片段', '复制'), btn('delete', 'trash-2', '删除片段', '删除')) +
        row(btn('hideScene', 'eye-off', '预览和导出时跳过此片段', '隐藏片段', count === 1 ? 'disabled' : '')),
    )
  } else {
    const p = at(l, t),
      keys = l.keys || [],
      onKey = keys.some((k) => k.t === t)
    html +=
      '<div class="layername">' +
      icon(icons[l.type]) +
      '<input data-prop="name" value="' +
      esc(l.name) +
      '">' +
      layerToggles(l) +
      '</div>'
    if (l.locked)
      html +=
        '<button data-do="lock" class="locktip" data-for="' +
        l.id +
        '">' +
        icon('lock-keyhole') +
        '图层已锁定，点击解锁</button>'
    html += '<fieldset ' + (l.locked ? 'disabled' : '') + '>'
    if (l.type === 'text') {
      html += group(
        '文本',
        '<textarea rows="' +
          (l.align === 'justify' ? 7 : clamp(l.text.split('\n').length + 1, 2, 5)) +
          '" data-prop="text" spellcheck="false">' +
          esc(l.text) +
          '</textarea>' +
          row(
            dropdown(
              'font',
              l.font,
              [
                'Source Sans 3',
                'Arial',
                'Arial Black',
                'Helvetica Neue',
                'PingFang SC',
                'Songti SC',
                'Trebuchet MS',
                'Georgia',
                'Times New Roman',
                'Courier New',
              ].map((f) => [f, f]),
            ),
            num('size', '字号', l.size, 1, 1000),
          ) +
          row(
            dropdown('weight', l.weight, [
              [400, '常规'],
              [500, '中等'],
              [600, '半粗'],
              [700, '粗体'],
              [900, '特粗'],
            ]),
            dropdown('align', l.align, [
              ['left', '左对齐'],
              ['center', '居中'],
              ['right', '右对齐'],
              ['justify', '两端对齐'],
            ]),
            l.gradient ? '' : color('color', '', l.color),
          ) +
          row(
            num('tracking', '字距', l.tracking ?? 0, -100, 200, 0.1, 'px'),
            num('slant', '倾斜', l.slant ?? 0, -60, 60, 0.5, '°'),
          ) +
          (l.align === 'justify' || l.text.includes('\n') ? row(num('lineHeight', '行高', l.lineHeight ?? 1.2, 1, 3, 0.01, '×')) : '') +
          row(
            num('stroke', '描边', l.stroke || 0, 0, 60, 1, 'px'),
            color('strokeColor', '描边色', l.strokeColor || '#111111'),
          ),
      )
      if (l.gradient)
        html += group(
          '文字渐变',
          '<div class="row gradient">' +
            l.gradient.map(([, value], i) => color('stop' + i, '', value)).join('') +
            '</div>' +
            row(num('gradientAngle', '角度', l.gradientAngle ?? 0, -180, 180, 1, '°')),
          '起点 → 终点',
        )
    } else if (l.type === 'code') {
      html += componentGroup(l, project)
    } else if (l.file) {
      const a = project.library.find((a) => a.file === l.file)
      const c = l.crop || [0, 0, a.w, a.h]
      html += group(
        '素材',
        '<div class="source">' +
          esc(l.file.split('/').pop()) +
          '</div>' +
          (l.type === 'video' ? row(num('offset', '入点', l.offset, 0, a.frames - 1, 0.1, '帧')) + speedControls(l) : '') +
          row(
            num('blur', '模糊', l.blur || 0, 0, 32, 0.1, 'px'),
            l.type === 'image'
              ? num('whiteOutline', '白边', l.whiteOutline || 0, 0, 4, 1, 'px')
              : dropdown('fit', l.fit || 'stretch', [
                  ['stretch', '拉伸填充'],
                  ['cover', '等比铺满'],
                  ['extend', '延展边缘'],
                ]),
          ) +
          '<details class="crop"><summary>' +
          icon('crop') +
          '裁切源画面 · ' +
          a.w +
          ' × ' +
          a.h +
          '</summary>' +
          row(num('c0', 'X', c[0], 0, a.w - 1), num('c1', 'Y', c[1], 0, a.h - 1)) +
          row(num('c2', 'W', c[2], 1, a.w), num('c3', 'H', c[3], 1, a.h)) +
          btn('uncrop', 'rotate-ccw', '恢复完整画面', '重置裁切') +
          '</details>' +
          (l.type === 'image'
            ? dropdown('blend', l.blend || 'normal', [
                ['normal', '正常混合'],
                ['multiply', '正片叠底'],
                ['white', '白色剪影'],
                ['black', '黑色剪影'],
                ['reverse', '白底反白'],
              ])
            : ''),
        btn('replace', 'replace', '在素材库中选择替代素材', '替换'),
      )
    } else {
      html += group(
        '外观',
        row(color('color', '颜色', l.color), num('line', '线宽', l.line || 5, 1, 200)) +
          (l.type === 'arrow'
            ? ''
            : row(
                dropdown('fill', !!l.fill, [
                  ['false', '仅描边'],
                  ['true', '填充'],
                ]),
                l.type === 'rect' ? num('radius', '圆角', l.radius || 0, 0, 2000) : '',
              )),
      )
    }
    const keyUI =
      btn('prevkey', 'chevron-left', '上一个关键帧') +
      btn(
        'key',
        onKey ? 'diamond-minus' : 'diamond-plus',
        onKey ? '删除关键帧' : '添加关键帧',
        '',
        onKey ? 'class="active"' : '',
      ) +
      btn('nextkey', 'chevron-right', '下一个关键帧')
    html += group(
      '变换',
      row(num('x', 'X', p.x), num('y', 'Y', p.y)) +
        row(num('w', 'W', p.w, 1), num('h', 'H', p.h, 1)) +
        row(
          num('angle', '旋转', p.angle, -3600, 3600, 1, '°'),
          num('opacity', '不透明', p.opacity * 100, 0, 100, 1, '%'),
        ) +
        (keys.length ? '<p class="keyhint">变换动画已开启 · ' + keys.length + ' 个关键帧</p>' : ''),
      keyUI,
    )
    html += group(
      '片段内时间',
      row(num('in', '开始', l.in, 0, l.out - 1, 1, '帧'), num('out', '结束', l.out, l.in + 1, s.n, 1, '帧')) +
        row(
          num('fadeIn', '淡入', l.fadeIn || 0, 0, s.n, 1, '帧'),
          num('fadeOut', '淡出', l.fadeOut || 0, 0, s.n, 1, '帧'),
        ),
      '共 ' + s.n + ' 帧',
    )
    html += group(
      '排列',
      row(btn('up', 'arrow-up', '向上移动一层', '上移'), btn('down', 'arrow-down', '向下移动一层', '下移')) +
        row(btn('copy', 'copy', '复制图层', '复制'), btn('delete', 'trash-2', '删除图层', '删除')),
    )
    html += '</fieldset>'
  }
  const open = $('.crop')?.open
  el.innerHTML = html
  if (open && $('.crop')) $('.crop').open = true
  el.scrollTop = pos
}
