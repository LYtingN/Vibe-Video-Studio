# 工程格式（project.json v1）

一个工程就是一个文件夹：

```
my-video/
  project.json   唯一的数据源，人和 agent 都改它
  media/         素材（视频、图片），project.json 里的 file 都相对这里
  thumbs/        缩略图和时间线胶片条（可选）
  components/    Canvas 代码组件，见下方"code"
  generators/    离线生成器：HTML 动画、Blender / Python 脚本
  exports/       导出的 MP4（不进 git）
  backups/       旧版编辑器的备份，新版不再写入
  .studio/       编辑器和 agent 的工作数据（不进 git）
    history.git    project.json 的版本历史（vvs history / 编辑器"历史"面板）
    context.json   编辑器当前的片段、帧号、选中图层和标记，用 vvs context 查看
    marks.json     用户放在画面上的标记，用 vvs marks 查看
                   { id: "m1", scene, frame（片段内帧号）, x, y, [w, h], note }，有 w/h 的是框，没有的是点
    renders/       vvs render 的默认输出目录
```

校验规则以 `src/model.js` 的 `validate()` 为准，出错时会指出是哪个片段或图层。改完可以运行 `vvs validate <dir>` 检查。

## 约定

- 坐标系固定为 1920 × 1080，原点在左上角，单位是像素。
- 时间一律以帧为单位，30 fps。片段内的帧号从 0 开始，`out` 是不含的结束帧。
- 时间码 `mm:ss:ff` 表示分、秒、帧。
- `id` 只能包含字母、数字、`_`、`.`、`-`，片段和图层的 id 在整个工程里唯一。

## 顶层

| 字段 | 类型 | 说明 |
|---|---|---|
| `version` | `1` | 格式版本 |
| `name` | string | 工程名 |
| `width` / `height` / `fps` | `1920` / `1080` / `30` | 目前固定 |
| `chapters` | `{ [id]: 标题 }` | 章节，片段通过 `chapter` 引用 |
| `library` | Asset[] | 素材库 |
| `scenes` | Scene[] | 按播放顺序排列的片段 |
| `reference` | string，可选 | 原片（library 中的视频），按 V 时对照显示 |

## Asset

| 字段 | 说明 |
|---|---|
| `file` | 相对 `media/` 的路径 |
| `type` | `video` 或 `image` |
| `w`, `h` | 原始像素尺寸 |
| `frames` | 视频帧数（按 30 fps 计），图片为 0 |
| `thumb` | 可选，`thumbs/` 下的缩略图 |
| `generated` | 可选，`{ "by": "生成命令" }`：这个素材是怎么生成的，`vvs regen` 会重新运行它。`vvs capture` 会自动写入 |

## Scene

| 字段 | 说明 |
|---|---|
| `id`, `name`, `chapter` | 编号、名称、所属章节 |
| `n` | 时长（帧） |
| `layers` | 图层，数组靠前的先画，靠后的盖在上面 |
| `hidden` | 可选，隐藏后预览和导出都跳过 |
| `kind`, `desc` | 可选，自由文本说明 |
| `thumb` | 可选，片段列表缩略图 |
| `strip` | 可选，20 × 20 胶片条拼图，均匀采样本片段，用于时间线 |
| `ref` | 可选，本片段在 `reference` 原片中的起始帧 |

## Layer：所有类型共有

| 字段 | 说明 |
|---|---|
| `id`, `name`, `type` | `type` 是 `video` `image` `text` `rect` `ellipse` `arrow` `code` 之一 |
| `x`, `y`, `w`, `h`, `angle`, `opacity` | 位置、尺寸、角度（度）、不透明度 0–1 |
| `in`, `out` | 片段内的起止帧 |
| `keys` | 可选，关键帧 `{ t, x, y, w, h, angle, opacity }`，`t` 是片段内帧号，帧之间线性插值 |
| `fadeIn`, `fadeOut` | 可选，淡入淡出帧数 |
| `fadeStart`, `fadeEnd` | 可选，淡入淡出参考的起止帧，默认等于 `in` 和 `out` |
| `hidden`, `locked` | 可选 |
| `blend` | 可选，`multiply` |

## 各类型的专有字段

**video**：`file`；`offset`（素材入点，帧）；`speed`（倍速）；`crop: [sx, sy, sw, sh]`（素材像素坐标）；`fit: cover | extend`。
片段内第 `t` 帧取素材第 `offset + (t - in) × speed` 帧。

**image**：`file`；`crop`；`whiteOutline`（白色描边宽度）；`blur`。

**text**：`text`（`\n` 换行，`Name^{1,2}` 渲染为上标）；`size`；`color`；`font`；`weight`；`align: left | center | right | justify`；`stroke` 和 `strokeColor`（描边）；`tracking`（字距）；`lineHeight`；`slant`（倾斜角度）；`gradient: [[0, '#hex'], [1, '#hex']]` 和 `gradientAngle`；`naturalFit` 或 `uniformFit`（缩放方式）。

**rect / ellipse**：`color`；`fill`（true 填充，false 描边）；`line`（线宽）；`radius`（矩形圆角）。

**arrow**：`color`；`line`；`fill`。

**code**：`src`（`components/xxx.js` 或内置的 `studio:counter`、`studio:spotlight`、`studio:adjust`）；`props`（传给组件的参数）；可选 `file`（library 中的素材，作为 `source` 传入；视频还需要 `offset`、`speed`，和 video 图层一样）。

组件模块：

```js
export const params = {           // 编辑器据此生成参数面板；type: number | text | color | select | boolean | numbers
  to: { type: 'number', default: 95, min: 0, max: 100, label: '目标值' },
}
export function draw(ctx, { t, frame, fps, w, h, props, source, box }) {
  // ctx 已平移、旋转到图层的框，在 0,0 – w,h 内绘制；t 为图层开始后的帧数（导出其他帧率时可能是小数）
}
```

画面必须只由 `t` 和 `props`（以及 `source`）决定：不要用 requestAnimationFrame、setTimeout、Date.now() 或没有种子的随机数，否则预览和导出会不一致。组件出错时，框里会画出错误信息，`vvs render` 的输出也会带上 `warnings`。
