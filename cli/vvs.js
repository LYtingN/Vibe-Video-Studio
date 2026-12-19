#!/usr/bin/env node
// vvs — command line for Vibe Video Studio. Every command takes a project folder
// (default: the current directory). Agents and people use the same commands.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { startServer } from '../server.js'
import { validate, indexScenes, parseTime, tc, FPS, W, H } from '../src/model.js'

const usage = `用法: vvs <命令> [工程目录] [选项]

  open [dir] [--port 4317] [--no-browser]   启动编辑器并在 Chrome 中打开工程
  init <dir> [--name 名称]                   新建空白工程
  validate [dir]                             校验 project.json 并检查素材文件是否存在
  info [dir]                                 列出章节、片段、时长和图层数量
  context [dir]                              输出编辑器当前的片段、帧和选中图层（.studio/context.json）
  render [dir] [选项]                        渲染画面为 PNG，与导出一致，供 agent 查看
      --scene B02          片段编号，默认为编辑器当前片段
      --frames 0,30,59     片段内帧号；或 --count 6 均匀取帧（默认 6）
      --at 00:10:00        全片时间码，渲染单帧；--at current 为编辑器当前帧
      --height 360         每格高度，单帧默认 720
      --out file.png       输出路径，默认 .studio/renders/
`

const [cmd, ...rest] = process.argv.slice(2)
const flags = {},
  args = []
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]
  if (a.startsWith('--no-')) flags[a.slice(5)] = false
  else if (a.startsWith('--')) flags[a.slice(2)] = rest[++i]
  else args.push(a)
}
const dir = path.resolve(args[0] || '.')

function load() {
  const file = path.join(dir, 'project.json')
  if (!fs.existsSync(file)) throw Error('找不到 ' + file)
  return validate(JSON.parse(fs.readFileSync(file, 'utf8')))
}

function readContext() {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.studio', 'context.json'), 'utf8'))
  } catch {
    return null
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

const commands = {
  async open() {
    load()
    const { url } = await startServer({ project: dir, port: Number(flags.port || process.env.PORT || 4317) })
    if (flags.browser !== false) openBrowser(url)
  },

  init() {
    if (fs.existsSync(path.join(dir, 'project.json'))) throw Error('已存在 ' + path.join(dir, 'project.json'))
    for (const sub of ['media', 'thumbs']) fs.mkdirSync(path.join(dir, sub), { recursive: true })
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
    validate(project)
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2) + '\n')
    fs.writeFileSync(path.join(dir, '.gitignore'), 'exports/\nbackups/\n.studio/\n*.tmp\n*.part\n')
    console.log('已新建工程 ' + dir + '\n下一步: vvs open ' + path.relative(process.cwd(), dir))
  },

  validate() {
    const p = load()
    const missing = p.library.filter((a) => !fs.existsSync(path.join(dir, 'media', a.file))).map((a) => a.file)
    const thumbs = [...p.library, ...p.scenes]
      .flatMap((x) => [x.thumb, x.strip])
      .filter((t) => t && !fs.existsSync(path.join(dir, 'thumbs', t)))
    if (missing.length) console.error('缺少素材 media/: ' + missing.join(', '))
    if (thumbs.length) console.error('缺少缩略图 thumbs/: ' + thumbs.join(', '))
    if (missing.length) process.exitCode = 1
    else console.log('工程有效: ' + p.scenes.length + ' 个片段, ' + p.library.length + ' 个素材')
  },

  context() {
    const context = readContext()
    if (!context) throw Error('还没有上下文：先用 vvs open 打开工程，编辑器会写入 .studio/context.json')
    const age = Math.round((Date.now() - Date.parse(context.updatedAt)) / 1000)
    console.log(JSON.stringify({ ...context, ageSeconds: age }, null, 2))
  },

  async render() {
    const p = load()
    const { list } = indexScenes(p)
    const context = readContext()
    let scene, frames
    if (flags.at) {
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
      flags.out ||
        path.join(dir, '.studio', 'renders', scene.id + '-' + (frames.length > 3 ? frames.length + 'f' : frames.join('_')) + '.png'),
    )
    const { chromium } = await import('playwright-core')
    const { server, url } = await startServer({ project: dir, port: 0, log: () => {} })
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(url + '/src/headless.html')
      const data = await page.evaluate(
        async ([project, id, frames, height, start]) =>
          (await import('/src/export.js')).renderSheet(project, id, frames, height, start),
        [p, scene.id, frames, height, start],
      )
      if (errors.length) throw Error(errors.join('\n'))
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, Buffer.from(data.split(',')[1], 'base64'))
    } finally {
      await browser.close()
      server.close()
    }
    console.log(
      JSON.stringify({
        file: out,
        scene: scene.id,
        hidden: !!scene.hidden,
        frames: frames.map((t) => ({ local: t, ...(start != null && { global: start + t, timecode: tc(start + t) }) })),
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
}

try {
  if (!commands[cmd]) {
    console.log(usage)
    process.exitCode = cmd && cmd !== 'help' ? 1 : 0
  } else await commands[cmd]()
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
