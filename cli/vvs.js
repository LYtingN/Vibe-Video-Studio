#!/usr/bin/env node
// vvs — command line for Vibe Video Studio. Every command takes a project folder
// (default: the current directory). Agents and people use the same commands.
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { startServer } from '../server.js'
import * as history from '../lib/history.js'
import { validate, indexScenes, parseTime, diffProjects, tc, FPS, W, H } from '../src/model.js'

const usage = `用法: vvs <命令> [工程目录] [选项]

  open [dir] [--port 4317] [--no-browser]   启动编辑器并在 Chrome 中打开工程
  init <dir> [--name 名称]                   新建空白工程
  setup [dir]                                写入给 agent 的说明和 hook（AGENTS.md、CLAUDE.md、.claude/、.codex/）；open 和 init 会自动执行
  validate [dir]                             校验 project.json，检查素材和组件文件
  info [dir]                                 列出章节、片段、时长和图层数量
  context [dir] [--brief]                    编辑器当前的片段、帧、选中图层和标记
  marks [dir] [--remove m2] [--clear]        列出画面上的标记，或在处理完后删除
  render [dir] [选项]                        渲染画面为 PNG，与导出一致，供 agent 查看
      --scene B02          片段编号，默认为编辑器当前片段
      --frames 0,30,59     片段内帧号；或 --count 6 均匀取帧（默认 6）
      --at 00:10:00        全片时间码，渲染单帧；--at current 为编辑器当前帧
      --mark m2            渲染标记 m2 所在的那一帧
      --no-marks           不画出用户的标记（默认会画）
      --height 360         每格高度，单帧默认 720
      --out file.png       输出路径，默认 .studio/renders/
  history [dir] [--diff <版本>] [--limit 30]  版本历史；--diff 列出从该版本到当前的变化
  restore [dir] --to <版本>                  把 project.json 恢复到某个版本（会先保存当前版本）
  capture [dir] --page generators/x.html --duration 3 --out generated/x.mp4 [--fps 30] [--width 1920] [--height 1080]
                                             逐帧截取 HTML 动画生成视频素材，并记下生成方式；输出 .webm 时保留透明背景
  regen [dir] [--file generated/x.mp4]       按记录的生成方式重新生成素材（HTML、Blender、Python 等）
  hook <prompt|edited>                       供 Claude Code / Codex 的 hook 调用，从标准输入读取事件
`

const [cmd, ...rest] = process.argv.slice(2)
const flags = {},
  args = []
const booleans = new Set(['clear', 'brief'])
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]
  if (a.startsWith('--no-')) flags[a.slice(5)] = false
  else if (booleans.has(a.slice(2))) flags[a.slice(2)] = true
  else if (a.startsWith('--')) flags[a.slice(2)] = rest[++i]
  else args.push(a)
}
let dir = path.resolve((cmd === 'hook' ? args[1] : args[0]) || '.')
const cli = fileURLToPath(import.meta.url)
const studio = path.resolve(path.dirname(cli), '..')
// Hooks run outside this process, so name node by its PATH entry (a stable symlink such as
// /opt/homebrew/bin/node) rather than the versioned binary that survives only until an upgrade.
const nodeBin =
  (process.env.PATH || '')
    .split(path.delimiter)
    .map((d) => path.join(d, process.platform === 'win32' ? 'node.exe' : 'node'))
    .find((f) => fs.existsSync(f)) || process.execPath
const vvs = '"' + nodeBin + '" "' + cli + '"'
const at = (...p) => path.join(dir, ...p)
const hash = (data) => createHash('sha256').update(data).digest('hex')

function load() {
  if (!fs.existsSync(at('project.json'))) throw Error('找不到 ' + at('project.json'))
  return validate(JSON.parse(fs.readFileSync(at('project.json'), 'utf8')))
}
const save = (p) => fs.writeFileSync(at('project.json'), JSON.stringify(p, null, 2) + '\n')
const readJSON = (...p) => {
  try {
    return JSON.parse(fs.readFileSync(at(...p), 'utf8'))
  } catch {
    return null
  }
}
const readMarks = () => readJSON('.studio', 'marks.json')?.marks || []
function writeMarks(marks) {
  fs.mkdirSync(at('.studio'), { recursive: true })
  fs.writeFileSync(at('.studio', 'marks.json'), JSON.stringify({ marks }, null, 2) + '\n')
}

// Everything that would stop the project from opening or rendering: schema errors, missing media,
// missing component modules. Missing thumbnails only warn.
function problems() {
  let p
  try {
    p = load()
  } catch (e) {
    return { errors: [e.message], warnings: [] }
  }
  const errors = [],
    warnings = []
  for (const a of p.library)
    if (!fs.existsSync(at('media', a.file)))
      errors.push('缺少素材 media/' + a.file + (a.generated ? '（可用 vvs regen --file ' + a.file + ' 生成）' : ''))
  for (const s of p.scenes)
    for (const l of s.layers)
      if (l.type === 'code') {
        const file = l.src.startsWith('studio:')
          ? path.join(studio, 'src', 'components', l.src.slice(7) + '.js')
          : at(l.src)
        if (!fs.existsSync(file)) errors.push('缺少组件 ' + l.src + '（' + s.id + '/' + l.id + '）')
      }
  for (const x of [...p.library, ...p.scenes])
    for (const t of [x.thumb, x.strip]) if (t && !fs.existsSync(at('thumbs', t))) warnings.push('缺少缩略图 thumbs/' + t)
  return { p, errors, warnings }
}

// The guide agents read when started in a project folder. Only the marked block is ours;
// anything else in AGENTS.md belongs to the person and is left alone.
const guide = () => `<!-- vvs:start -->
## 视频工程（Vibe Video Studio）

这个文件夹是一个视频工程。用户在浏览器编辑器里看画面、选中图层、在画面上放标记；你在终端里修改工程。每条用户消息后面会自动附上编辑器的当前状态（片段、帧、选中图层、标记）。

\`vvs\` 指 \`${vvs}\`。工程格式见 ${path.join(studio, 'docs', 'project-format.md')}。

### 工程的组成

- \`project.json\`：时间线，唯一的数据源。哪个素材或组件、第几帧、放在哪、参数是多少。直接修改它，编辑器会自动刷新。
- \`media/\`：素材，只增不改。可以在 \`media/generated/\` 里生成新素材，不要覆盖或删除已有素材。
- \`components/\`：Canvas 代码组件，画面和动画都可以写成组件，作为 \`"type": "code"\` 图层放进时间线。
- \`generators/\`：离线生成器，例如 HTML 动画、Blender 的 bpy 脚本、Python 脚本，生成的视频放进 \`media/generated/\`。

### 写组件（components/xxx.js）

\`\`\`js
export const params = { color: { type: 'color', default: '#fff', label: '颜色' } } // 编辑器会生成参数面板
export function draw(ctx, { t, frame, fps, w, h, props, source, box }) { /* 在 w × h 的框里画 */ }
\`\`\`

唯一的规则：**画面只由 t（图层开始后的帧数，可能是小数）和 props 决定**。不要用 requestAnimationFrame、setTimeout、Date.now() 或没有种子的 Math.random()，否则预览和导出会不一致。图层设置了 \`file\` 时，对应帧会作为 \`source\` 传入，可以用来做调色、抠像等特效（可用 WebGL）。内置组件有 \`studio:counter\`、\`studio:spotlight\`、\`studio:adjust\`。

### 离线生成

- HTML 动画：页面放在 \`generators/\`，导出 \`window.seek(t)\`（秒），或者只用 CSS 动画 / Web Animations；然后运行 \`vvs capture --page generators/x.html --duration 3 --out generated/x.mp4\`，输出 .webm 时保留透明背景。
- Blender、Python 等：运行脚本生成到 \`media/generated/\`，在 library 里给这个素材写上 \`"generated": { "by": "生成命令" }\`，之后用 \`vvs regen\` 重新生成。

### 命令

| 命令 | 用途 |
|---|---|
| \`vvs context\` | 编辑器当前状态的完整信息 |
| \`vvs marks\` | 用户放的标记（点或框，编号 m1、m2…，带备注）；处理完用 \`--remove m1\` 删除 |
| \`vvs validate\` | 校验工程（改完 project.json 后会自动运行） |
| \`vvs render --scene B02 --count 6\` | 渲染拼图；\`--mark m2\`、\`--at current\` 渲染单帧。输出 PNG 路径，读取图片查看效果 |
| \`vvs history\` / \`vvs restore --to <版本>\` | 版本历史；每次修改都有记录，可以放心尝试 |

### 建议

- 用户说"这个"通常指选中的图层，"这里"通常指标记。
- 改完画面后用 \`vvs render\` 看一眼结果，尤其是位置相关的修改。
- 坐标是 1920 × 1080 像素；时间单位是帧（30 fps），\`in\`、\`out\`、\`keys[].t\` 都是片段内帧号。保留已有图层的 id。
- 简单的标注优先用文字、箭头、矩形等基本图层，方便用户在编辑器里直接拖动修改。基本图层表达不了的，再写组件或用生成器。
<!-- vvs:end -->`

// Hooks make the loop reliable instead of hoping the agent remembers: every prompt carries the
// editor state, every edit to project.json is validated. Entries we own are found by their command.
function installHooks(file, entries) {
  let data = {}
  if (fs.existsSync(file))
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      console.log('提示: ' + file + ' 不是有效的 JSON，没有写入 hook')
      return false
    }
  const ours = (h) => /vvs\.js"? hook (prompt|edited)/.test(h.command || '')
  data.hooks ??= {}
  for (const event of Object.keys(data.hooks)) {
    data.hooks[event] = data.hooks[event]
      .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) }))
      .filter((g) => g.hooks.length)
    if (!data.hooks[event].length) delete data.hooks[event]
  }
  for (const [event, group] of Object.entries(entries)) (data.hooks[event] ??= []).push(group)
  const next = JSON.stringify(data, null, 2) + '\n'
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === next) return false
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, next)
  return true
}
function setup() {
  const agents = at('AGENTS.md'),
    claude = at('CLAUDE.md')
  const before = fs.existsSync(agents) ? fs.readFileSync(agents, 'utf8') : ''
  const block = /<!-- vvs:start -->[\s\S]*?<!-- vvs:end -->/
  const after = block.test(before) ? before.replace(block, guide()) : (before ? before.trimEnd() + '\n\n' : '') + guide() + '\n'
  const changed = []
  if (after !== before) {
    fs.writeFileSync(agents, after)
    changed.push('AGENTS.md')
  }
  if (!fs.existsSync(claude)) {
    fs.writeFileSync(claude, '@AGENTS.md\n')
    changed.push('CLAUDE.md')
  } else if (!/@AGENTS\.md/.test(fs.readFileSync(claude, 'utf8')))
    console.log('提示: ' + claude + ' 没有引用 AGENTS.md。加一行 @AGENTS.md，Claude Code 才会读到工程说明')
  const hook = (event) => ({ type: 'command', command: vvs + ' hook ' + event })
  if (
    installHooks(at('.claude', 'settings.json'), {
      UserPromptSubmit: { hooks: [hook('prompt')] },
      PostToolUse: { matcher: 'Edit|Write|MultiEdit|Bash', hooks: [hook('edited')] },
    })
  )
    changed.push('.claude/settings.json')
  if (
    installHooks(at('.codex', 'hooks.json'), {
      UserPromptSubmit: { hooks: [hook('prompt')] },
      PostToolUse: { matcher: 'Bash|apply_patch', hooks: [hook('edited')] },
    })
  ) {
    changed.push('.codex/hooks.json')
    console.log('提示: Codex 需要信任工程里的 hook，第一次在这个文件夹启动 Codex 时运行 /hooks 并选择信任')
  }
  if (changed.length) console.log('已写入给 agent 的说明和 hook: ' + changed.join('、'))
}

// A few lines appended to every prompt so the agent always knows what the person is pointing at.
function brief() {
  const lines = []
  let p
  try {
    p = load()
  } catch (e) {
    return '[Vibe Video Studio] project.json 当前无效：' + e.message + '\n'
  }
  const { list, total } = indexScenes(p)
  lines.push('[Vibe Video Studio] 工程「' + p.name + '」，全片 ' + tc(total) + '，' + p.scenes.length + ' 个片段。')
  const c = readJSON('.studio', 'context.json')
  if (!c) lines.push('编辑器：没有打开过（没有 .studio/context.json）。')
  else {
    const age = Math.round((Date.now() - Date.parse(c.updatedAt)) / 60000)
    lines.push(
      '编辑器：片段 ' + c.scene.id + '「' + c.scene.name + '」第 ' + c.frame.local + ' 帧（全片 ' + c.frame.timecode + '）' +
        (c.dirty ? '；用户有未保存的修改，改文件前先请用户保存' : '') +
        (age >= 10 ? '；这是 ' + age + ' 分钟前的状态，编辑器可能没开' : '') +
        '。',
    )
    const s = c.selection
    lines.push(
      s
        ? '选中图层：' + c.scene.id + '/' + s.id + '「' + s.name + '」' + s.type + '，x ' + s.x + ' y ' + s.y + ' w ' + s.w + ' h ' + s.h +
            '，第 ' + s.in + '–' + s.out + ' 帧' + (s.keyframes ? '，' + s.keyframes + ' 个关键帧' : '') +
            (s.text ? '，文字「' + s.text.slice(0, 40) + '」' : '') + (s.file ? '，素材 ' + s.file : '') + '。'
        : '选中图层：无。',
    )
    if (c.alsoSelected?.length)
      lines.push('同时选中：' + c.alsoSelected.map((o) => c.scene.id + '/' + o.id + '「' + o.name + '」').join('、') + '。')
  }
  const marks = readMarks()
  if (marks.length)
    lines.push(
      '画面标记：' +
        marks
          .map((m) => {
            const o = list.find((it) => it.s.id === m.scene)
            return (
              m.id + ' ' + m.scene + ' 第 ' + m.frame + ' 帧' + (o ? '（' + tc(o.start + m.frame) + '）' : '') + ' ' +
              (m.w != null ? '框 x ' + m.x + ' y ' + m.y + ' w ' + m.w + ' h ' + m.h : '点 (' + m.x + ', ' + m.y + ')') +
              (m.note ? '「' + m.note + '」' : '')
            )
          })
          .join('；') + '。',
    )
  lines.push('工具：vvs = ' + vvs + '（context / render / validate / history），说明见 AGENTS.md。')
  return lines.join('\n') + '\n'
}

async function readStdin() {
  if (process.stdin.isTTY) return {}
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}
function findProject(start) {
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(d, 'project.json'), 'utf8'))
      if (p.version === 1 && Array.isArray(p.scenes)) return d
    } catch {}
    if (path.dirname(d) === d) return null
  }
}

function openBrowser(url) {
  const [bin, argv] =
    process.platform === 'darwin'
      ? ['open', ['-a', 'Google Chrome', url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]]
  execFile(bin, argv, (e) => e && process.platform === 'darwin' && execFile('open', [url]))
}

// Width, height and frame count (at the 30 fps timeline rate) of a media file.
function probe(file) {
  return new Promise((ok, no) =>
    execFile(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
      (e, out) => {
        if (e) return no(Error('ffprobe 无法读取 ' + file + '：' + e.message))
        const d = JSON.parse(out),
          s = d.streams[0]
        const image = /\.(png|jpe?g|webp)$/i.test(file)
        ok({ type: image ? 'image' : 'video', w: s.width, h: s.height, frames: image ? 0 : Math.max(1, Math.round(+d.format.duration * FPS)) })
      },
    ),
  )
}
function runShell(command) {
  const line = command.replace(/^vvs(?=\s)/, vvs)
  return new Promise((ok, no) =>
    spawn(line, { cwd: dir, shell: true, stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', (code) =>
      code === 0 ? ok() : no(Error('命令失败（退出码 ' + code + '）：' + command)),
    ),
  )
}
async function addGenerated(file, by) {
  const p = load()
  const meta = await probe(at('media', file))
  const entry = { file, ...meta, generated: { by } }
  const i = p.library.findIndex((a) => a.file === file)
  if (i >= 0) p.library[i] = { ...p.library[i], ...entry }
  else p.library.push(entry)
  save(validate(p))
  return entry
}

async function withBrowser(fn) {
  const { chromium } = await import('playwright-core')
  const { server, url } = await startServer({ project: dir, port: 0, log: () => {} })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    return await fn(browser, url)
  } finally {
    await browser.close()
    server.close()
  }
}

const commands = {
  setup() {
    load()
    setup()
  },

  async open() {
    load()
    setup()
    const { url } = await startServer({ project: dir, port: Number(flags.port || process.env.PORT || 4317) })
    if (flags.browser !== false) openBrowser(url)
  },

  init() {
    if (fs.existsSync(at('project.json'))) throw Error('已存在 ' + at('project.json'))
    for (const sub of ['media/generated', 'thumbs', 'components', 'generators']) fs.mkdirSync(at(sub), { recursive: true })
    const name = flags.name || path.basename(dir)
    const project = {
      version: 1,
      name,
      width: W,
      height: H,
      fps: FPS,
      chapters: { A: '开场' },
      library: [],
      scenes: [
        {
          id: 'A01',
          chapter: 'A',
          name: '片名',
          n: 3 * FPS,
          layers: [
            { id: 'bg', type: 'rect', name: '背景', x: 0, y: 0, w: W, h: H, in: 0, out: 3 * FPS,
              opacity: 1, angle: 0, color: '#101418', fill: true, locked: true },
            { id: 'title', type: 'text', name: '片名', x: 160, y: 440, w: 1600, h: 200, in: 0, out: 3 * FPS,
              opacity: 1, angle: 0, text: name, size: 120, color: '#ffffff', font: 'Source Sans 3',
              weight: 600, align: 'center', fadeIn: 10 },
          ],
        },
      ],
    }
    save(validate(project))
    setup()
    fs.writeFileSync(at('.gitignore'), 'exports/\nbackups/\n.studio/\n*.tmp\n*.part\n')
    console.log('已新建工程 ' + dir + '\n下一步: vvs open ' + path.relative(process.cwd(), dir))
  },

  validate() {
    const { p, errors, warnings } = problems()
    for (const w of warnings) console.error(w)
    if (errors.length) {
      console.error(errors.join('\n'))
      process.exitCode = 1
    } else console.log('工程有效: ' + p.scenes.length + ' 个片段, ' + p.library.length + ' 个素材')
  },

  context() {
    if (flags.brief) return process.stdout.write(brief())
    const context = readJSON('.studio', 'context.json')
    if (!context) throw Error('还没有上下文：先用 vvs open 打开工程，编辑器会写入 .studio/context.json')
    const age = Math.round((Date.now() - Date.parse(context.updatedAt)) / 1000)
    console.log(JSON.stringify({ ...context, ageSeconds: age }, null, 2))
  },

  marks() {
    let marks = readMarks()
    if (flags.clear) {
      writeMarks([])
      return console.log('已清除 ' + marks.length + ' 个标记')
    }
    if (flags.remove) {
      const ids = String(flags.remove).split(',')
      writeMarks(marks.filter((m) => !ids.includes(m.id)))
      return console.log('已删除 ' + ids.join(', '))
    }
    const { list } = indexScenes(load())
    marks = marks.map((m) => {
      const o = list.find((it) => it.s.id === m.scene)
      return { ...m, ...(o && { global: o.start + m.frame, timecode: tc(o.start + m.frame) }) }
    })
    console.log(JSON.stringify(marks, null, 2))
  },

  async render() {
    const p = load()
    const { list } = indexScenes(p)
    const context = readJSON('.studio', 'context.json')
    const marks = readMarks()
    let scene, frames
    if (flags.mark) {
      const m = marks.find((it) => it.id === flags.mark || it.id === 'm' + flags.mark)
      if (!m) throw Error('找不到标记 ' + flags.mark)
      scene = p.scenes.find((s) => s.id === m.scene)
      if (!scene) throw Error('标记所在的片段 ' + m.scene + ' 已不存在')
      frames = [Math.min(m.frame, scene.n - 1)]
    } else if (flags.at) {
      const f = flags.at === 'current' ? context?.frame?.global : parseTime(flags.at)
      if (!Number.isInteger(f)) throw Error(flags.at === 'current' ? '没有编辑器上下文' : '无法识别的时间 ' + flags.at)
      const o = list.find((it) => it.end > f)
      if (!o || f < 0) throw Error('时间超出全片范围 ' + tc(list.at(-1).end))
      scene = o.s
      frames = [f - o.start]
    } else {
      const id = flags.scene || context?.scene?.id || list[0].s.id
      scene = p.scenes.find((s) => s.id === id)
      if (!scene) throw Error('找不到片段 ' + id)
      if (flags.frames) frames = String(flags.frames).split(',').map((x) => parseInt(x, 10))
      else {
        const count = Math.max(1, parseInt(flags.count || 6, 10))
        frames =
          count === 1
            ? [Math.floor(scene.n / 2)]
            : [...new Set(Array.from({ length: count }, (_, i) => Math.round((i * (scene.n - 1)) / (count - 1))))]
      }
      if (frames.some((t) => !(t >= 0 && t < scene.n))) throw Error(scene.id + ' 的帧号应在 0–' + (scene.n - 1) + ' 之间')
    }
    const height = parseInt(flags.height || (frames.length === 1 ? 720 : 360), 10)
    const start = list.find((it) => it.s === scene)?.start ?? null
    const out = path.resolve(
      flags.out || at('.studio', 'renders', scene.id + '-' + (frames.length > 3 ? frames.length + 'f' : frames.join('_')) + '.png'),
    )
    const warnings = new Set()
    await withBrowser(async (browser, url) => {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => m.type() === 'error' && warnings.add(m.text()))
      await page.goto(url + '/src/headless.html')
      const data = await page.evaluate(
        async ([project, id, frames, height, start, marks]) =>
          (await import('/src/export.js')).renderSheet(project, id, frames, height, start, marks),
        [p, scene.id, frames, height, start, flags.marks === false ? [] : marks.filter((m) => m.scene === scene.id)],
      )
      if (errors.length) throw Error(errors.join('\n'))
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, Buffer.from(data.split(',')[1], 'base64'))
    })
    console.log(
      JSON.stringify({
        file: out,
        scene: scene.id,
        hidden: !!scene.hidden,
        frames: frames.map((t) => ({ local: t, ...(start != null && { global: start + t, timecode: tc(start + t) }) })),
        ...(warnings.size && { warnings: [...warnings] }),
      }),
    )
  },

  info() {
    const p = load()
    const { total, list } = indexScenes(p)
    console.log(p.name + '  ' + p.width + '×' + p.height + ' @ ' + p.fps + 'fps  总长 ' + tc(total) + ' (' + total + ' 帧)')
    for (const [ch, title] of Object.entries(p.chapters)) {
      const items = list.filter((o) => o.s.chapter === ch)
      if (!items.length) continue
      console.log('\n' + ch + '  ' + title)
      for (const { s, start } of items)
        console.log('  ' + s.id.padEnd(8) + tc(start) + '  ' + String(s.n).padStart(5) + ' 帧  ' +
          String(s.layers.length).padStart(3) + ' 层  ' + s.name)
    }
    const hidden = p.scenes.filter((s) => s.hidden)
    if (hidden.length) console.log('\n隐藏片段: ' + hidden.map((s) => s.id).join(', '))
  },

  async history() {
    if (!(await history.available())) throw Error('没有找到 git，版本历史不可用')
    if (flags.diff) {
      const lines = diffProjects(await history.show(dir, flags.diff), load())
      return console.log(lines.length ? lines.join('\n') : '与当前版本相同')
    }
    await history.commit(dir, history.turnLabel(dir))
    for (const e of await history.log(dir, +flags.limit || 30))
      console.log(e.rev + '  ' + new Date(e.time).toLocaleString('zh-CN', { hour12: false }) + '  ' + e.message)
  },

  async restore() {
    if (!flags.to) throw Error('用法: vvs restore [dir] --to <版本号>')
    const old = validate(await history.show(dir, flags.to))
    await history.commit(dir, history.turnLabel(dir))
    save(old)
    await history.commit(dir, '恢复到 ' + flags.to)
    console.log('已恢复到版本 ' + flags.to + '，恢复前的版本也在历史里')
  },

  async capture() {
    const { page: pagePath, out } = flags,
      duration = +flags.duration
    if (!pagePath || !out || !(duration > 0))
      throw Error('用法: vvs capture [dir] --page generators/x.html --duration 3 --out generated/x.mp4 [--fps 30] [--width 1920] [--height 1080]')
    if (!/^generators\/[^]+\.html?$/.test(pagePath) || pagePath.includes('..')) throw Error('页面需要放在工程的 generators/ 文件夹里')
    if (!/\.(mp4|webm)$/i.test(out) || out.includes('..')) throw Error('--out 需要是 media/ 下的 .mp4 或 .webm 路径')
    const fps = +flags.fps || FPS,
      width = +flags.width || W,
      height = +flags.height || H
    const alpha = /\.webm$/i.test(out)
    const target = at('media', out)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const total = Math.round(duration * fps)
    await withBrowser(async (browser, url) => {
      const page = await browser.newPage({ viewport: { width, height } })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(url + '/' + pagePath, { waitUntil: 'load' })
      await page.evaluate(async () => {
        await document.fonts.ready
        if (window.vvsReady) await window.vvsReady
      })
      const ffmpeg = spawn('ffmpeg', [
        '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
        ...(alpha
          ? ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '24', '-auto-alt-ref', '0']
          : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-movflags', '+faststart']),
        target,
      ], { stdio: ['pipe', 'inherit', 'inherit'] })
      const done = new Promise((ok, no) => ffmpeg.on('exit', (code) => (code === 0 ? ok() : no(Error('ffmpeg 编码失败')))))
      // Time is an input: each frame seeks the page to t instead of letting it play in real time.
      for (let i = 0; i < total; i++) {
        await page.evaluate(async (t) => {
          if (typeof window.seek === 'function') await window.seek(t)
          else
            for (const a of document.getAnimations()) {
              a.pause()
              a.currentTime = t * 1000
            }
          await new Promise((r) => requestAnimationFrame(() => r()))
        }, i / fps)
        const png = await page.screenshot({ type: 'png', omitBackground: alpha })
        if (!ffmpeg.stdin.write(png)) await new Promise((r) => ffmpeg.stdin.once('drain', r))
      }
      ffmpeg.stdin.end()
      await done
      if (errors.length) console.error('页面报错: ' + errors.join('\n'))
    })
    const by = ['vvs capture --page', pagePath, '--duration', duration, '--out', out]
      .concat(fps !== FPS ? ['--fps', fps] : [], width !== W ? ['--width', width] : [], height !== H ? ['--height', height] : [])
      .join(' ')
    const entry = await addGenerated(out, by)
    console.log(JSON.stringify({ file: 'media/' + out, frames: total, asset: entry }))
  },

  async regen() {
    const p = load()
    const targets = p.library.filter((a) => a.generated && (!flags.file || a.file === flags.file))
    if (!targets.length) throw Error(flags.file ? '素材 ' + flags.file + ' 没有记录生成方式' : '工程里没有记录生成方式的素材')
    for (const a of targets) {
      console.log('▶ ' + a.file + '：' + a.generated.by)
      if (/^vvs capture\s/.test(a.generated.by)) await runShell(a.generated.by)
      else {
        await runShell(a.generated.by)
        await addGenerated(a.file, a.generated.by)
      }
    }
    console.log('已重新生成 ' + targets.length + ' 个素材')
  },

  async hook() {
    const event = args[0],
      input = await readStdin()
    const root = findProject(input.cwd || process.cwd())
    if (!root) return
    dir = root
    if (event === 'prompt') {
      // Whatever changed since the last version belongs to the previous turn; then name this one.
      await history.commit(root, history.turnLabel(root)).catch(() => {})
      fs.mkdirSync(at('.studio'), { recursive: true })
      const prompt = String(input.prompt || '').trim()
      fs.writeFileSync(at('.studio', 'turn.json'), JSON.stringify({ prompt: prompt.slice(0, 300), at: new Date().toISOString() }) + '\n')
      return process.stdout.write(brief())
    }
    if (event === 'edited') {
      // Runs after every edit or shell command; only a changed project.json is checked.
      let current
      try {
        current = hash(fs.readFileSync(at('project.json')))
      } catch {
        return
      }
      if (readJSON('.studio', 'checked.json')?.hash === current) return
      const { errors } = problems()
      if (!errors.length) {
        fs.mkdirSync(at('.studio'), { recursive: true })
        return fs.writeFileSync(at('.studio', 'checked.json'), JSON.stringify({ hash: current }) + '\n')
      }
      process.stderr.write('vvs: project.json 有问题，编辑器无法正确打开，请修正：\n' + errors.join('\n') + '\n')
      process.exitCode = 2
      return
    }
    throw Error('未知的 hook 事件 ' + event)
  },
}

try {
  if (!commands[cmd]) {
    console.log(usage)
    process.exitCode = cmd && cmd !== 'help' ? 1 : 0
  } else await commands[cmd]()
} catch (e) {
  console.error(e.message)
  process.exitCode = cmd === 'hook' && args[0] === 'prompt' ? 0 : 1
}
