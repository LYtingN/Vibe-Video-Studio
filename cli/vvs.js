#!/usr/bin/env node
// vvs — command line for Vibe Video Studio. Every command takes a project folder
// (default: the current directory). Agents and people use the same commands.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { startServer } from '../server.js'
import { validate, indexScenes, tc, FPS, W, H } from '../src/model.js'

const usage = `用法: vvs <命令> [工程目录] [选项]

  open [dir] [--port 4317] [--no-browser]   启动编辑器并在 Chrome 中打开工程
  init <dir> [--name 名称]                   新建空白工程
  validate [dir]                             校验 project.json 并检查素材文件是否存在
  info [dir]                                 列出章节、片段、时长和图层数量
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
    fs.writeFileSync(path.join(dir, '.gitignore'), 'exports/\nbackups/\n*.tmp\n*.part\n')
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
