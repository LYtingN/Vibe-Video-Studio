import http from 'node:http'
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import * as history from './lib/history.js'

// The studio serves its own UI from `app` and edits exactly one project folder.
// A project folder holds project.json plus media/, thumbs/, exports/, components/, generators/
// and .studio/ (context, marks, renders and the version history of project.json).
const app = fileURLToPath(new URL('.', import.meta.url))
const hash = (data) => createHash('sha256').update(data).digest('hex')
const mime = {
  '.woff2': 'font/woff2',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
}
const aliases = { '/': 'index.html', '/codec.js': 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs' }
function fail(code, msg) {
  throw Object.assign(new Error(msg), { status: code })
}

export function startServer({ project: dir, port = 4317, log = console.log }) {
  const root = fs.realpathSync(path.resolve(dir))
  const file = (...p) => path.join(root, ...p)
  if (!fs.existsSync(file('project.json'))) throw Error('找不到 ' + file('project.json'))
  // Editors subscribe to /api/events. Every write to project.json or .studio/marks.json, by the
  // editor or an agent, is announced with its revision so a stale editor can reload; component
  // files announce a reload. Each new project.json is also committed to the version history.
  const clients = new Set()
  const broadcast = (event, data = {}) => {
    for (const res of clients) res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n')
  }
  const revisionOf = (rel) => {
    try {
      return hash(fs.readFileSync(file(rel)))
    } catch {
      return null
    }
  }
  fs.mkdirSync(file('.studio'), { recursive: true })
  const record = (message) =>
    history
      .commit(root, message)
      .then((rev) => rev && broadcast('history', { rev }))
      .catch((e) => log('版本历史写入失败：' + e.message))
  // Record the state as opened before serving, so a later edit is never folded into this version.
  const opened = record('打开工程')
  // The editor's own save names itself; any other change is labelled with the agent turn.
  let saved = {}
  const watched = { 'project.json': 'project', '.studio/marks.json': 'marks' }
  const announced = {},
    pending = {}
  for (const rel in watched) announced[rel] = revisionOf(rel)
  const announce = (rel) => {
    clearTimeout(pending[rel])
    pending[rel] = setTimeout(() => {
      const revision = revisionOf(rel)
      if (revision === announced[rel] || (revision === null && rel === 'project.json')) return
      announced[rel] = revision
      broadcast(watched[rel], { revision })
      if (rel === 'project.json') record(revision === saved.revision ? saved.label : history.turnLabel(root))
    }, 120)
  }
  const onChange = (_, name) => {
    if (!name) return
    name = name.split(path.sep).join('/')
    if (watched[name]) return announce(name)
    if (name.startsWith('components/')) {
      clearTimeout(pending.components)
      pending.components = setTimeout(() => broadcast('components'), 120)
    }
  }
  const watchers = [fs.watch(root, { recursive: true }, onChange)]
  const readMarks = () => {
    try {
      return JSON.parse(fs.readFileSync(file('.studio', 'marks.json'))).marks || []
    } catch {
      return []
    }
  }
  const server = http.createServer(async (req, res) => {
    const json = (obj, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(obj))
    }
    try {
      const host = server.address().port
      if (!['localhost:' + host, '127.0.0.1:' + host].includes(req.headers.host)) fail(403, '仅限本机')
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'",
      )
      const u = new URL(req.url, 'http://' + req.headers.host)
      const url = decodeURIComponent(u.pathname)
      if (req.method === 'POST') {
        if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-studio'] !== 'vvs')
          fail(403, '不支持跨站写入')
        if (url === '/api/save') {
          let size = 0
          const parts = []
          for await (const part of req) {
            if ((size += part.length) > 16777216) fail(413, '工程文件超出限制')
            parts.push(part)
          }
          const { project, revision, label } = JSON.parse(Buffer.concat(parts))
          if (project?.version !== 1 || !project.scenes?.length) fail(400, '工程格式不正确')
          const prev = fs.readFileSync(file('project.json'))
          if (hash(prev) !== revision) fail(409, '磁盘工程已变化，请先下载当前 JSON，然后刷新页面')
          const data = JSON.stringify(project, null, 2) + '\n'
          if (hash(data) !== revision) {
            saved = { revision: hash(data), label: typeof label === 'string' && label ? label.slice(0, 120) : '编辑器保存' }
            const tmp = file('project.' + randomUUID() + '.tmp')
            fs.writeFileSync(tmp, data, { flag: 'wx' })
            fs.renameSync(tmp, file('project.json'))
          }
          return json({ revision: hash(data) })
        }
        // What the person is looking at, so an agent can resolve "this layer" or "here".
        if (url === '/api/context') {
          let size = 0
          const parts = []
          for await (const part of req) {
            if ((size += part.length) > 262144) fail(413, '上下文超出限制')
            parts.push(part)
          }
          const context = JSON.parse(Buffer.concat(parts))
          fs.mkdirSync(file('.studio'), { recursive: true })
          const tmp = file('.studio', 'context.' + randomUUID() + '.tmp')
          fs.writeFileSync(tmp, JSON.stringify(context, null, 2) + '\n')
          fs.renameSync(tmp, file('.studio', 'context.json'))
          return json({ ok: true })
        }
        // Points and boxes the person drops on the canvas for an agent to act on.
        if (url === '/api/marks') {
          let size = 0
          const parts = []
          for await (const part of req) {
            if ((size += part.length) > 262144) fail(413, '标记超出限制')
            parts.push(part)
          }
          const { marks } = JSON.parse(Buffer.concat(parts))
          if (!Array.isArray(marks)) fail(400, '标记格式不正确')
          const tmp = file('.studio', 'marks.' + randomUUID() + '.tmp')
          fs.writeFileSync(tmp, JSON.stringify({ marks }, null, 2) + '\n')
          fs.renameSync(tmp, file('.studio', 'marks.json'))
          return json({ ok: true })
        }
        if (url === '/api/export' || url === '/api/import') {
          const out = url === '/api/export'
          const folder = out ? 'exports' : 'media/imports'
          const name = path
            .basename(u.searchParams.get('name') || '')
            .replace(/[^a-zA-Z0-9_ .一-鿿-]/gu, '_')
            .slice(-112)
          const ext = path.extname(name).toLowerCase()
          if (out ? ext !== '.mp4' : !/^\.(mp4|webm|mov|jpg|jpeg|png|webp)$/i.test(ext))
            fail(400, '文件格式不支持')
          fs.mkdirSync(file(folder), { recursive: true })
          const rel =
            folder + '/' + name.slice(0, -ext.length) + '-' + Date.now() + '-' + randomUUID().slice(0, 4) + ext
          try {
            await pipeline(req, fs.createWriteStream(file(rel) + '.part', { flags: 'wx' }))
            fs.renameSync(file(rel) + '.part', file(rel))
          } catch (e) {
            fs.rmSync(file(rel) + '.part', { force: true })
            throw e
          }
          return json({ file: out ? rel : rel.slice(6) })
        }
        fail(404, '未知操作')
      }
      if (!['GET', 'HEAD'].includes(req.method)) fail(405, '不支持的操作')
      if (url === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
        res.write('retry: 1000\n\n')
        clients.add(res)
        req.on('close', () => clients.delete(res))
        return
      }
      if (url === '/api/marks') return json({ marks: readMarks() })
      if (url === '/api/history')
        return json({ available: await history.available(), entries: await history.log(root) })
      if (url.startsWith('/api/history/')) return json({ project: await history.show(root, url.slice(13)) })
      if (url === '/api/project') {
        const data = fs.readFileSync(file('project.json'))
        return json({ revision: hash(data), project: JSON.parse(data), folder: path.basename(root) })
      }
      // UI files come from the studio; everything else from the project folder.
      let base, rel
      if (Object.hasOwn(aliases, url)) [base, rel] = [app, aliases[url]]
      else if (url.startsWith('/src/')) [base, rel] = [app, url.slice(1)]
      else if (/^\/(media|thumbs|exports|backups|components|generators)\//.test(url) || url === '/project.json')
        [base, rel] = [root, url.slice(1)]
      else fail(404, '未找到')
      // Generator pages are AI-written HTML captured into video: allow inline scripts and CDN libraries.
      if (url.startsWith('/generators/'))
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'none'",
        )
      const target = path.join(base, rel)
      const ext = path.extname(rel).toLowerCase()
      if (
        rel.split('/').includes('..') ||
        !mime[ext] ||
        !fs.existsSync(target) ||
        !fs.realpathSync(target).startsWith(fs.realpathSync(base))
      )
        fail(404, '未找到文件')
      const { size } = fs.statSync(target)
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
      const start = range ? +range[1] : 0,
        end = range?.[2] ? Math.min(+range[2], size - 1) : size - 1
      if (start > end) fail(416, '无效范围')
      const headers = { 'Content-Type': mime[ext], 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' }
      if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
      if (/^(media|thumbs)\//.test(rel)) headers['Cache-Control'] = 'private, max-age=86400'
      res.writeHead(range ? 206 : 200, headers)
      if (req.method === 'HEAD') return res.end()
      const stream = fs.createReadStream(target, { start, end })
      res.on('close', () => stream.destroy())
      stream.on('error', () => res.destroy())
      stream.pipe(res)
    } catch (e) {
      if (!res.headersSent) json({ error: e.message }, e.status || 500)
      else res.destroy()
    }
  })
  server.on('close', () => {
    for (const w of watchers) w.close()
    for (const t of Object.values(pending)) clearTimeout(t)
  })
  // Open event streams would otherwise keep close() waiting forever.
  const close = server.close.bind(server)
  server.close = (cb) => {
    for (const res of clients) res.end()
    clients.clear()
    server.closeAllConnections()
    return close(cb)
  }
  return opened.then(() => new Promise((resolve, reject) => {
    server.once('error', (e) => reject(e.code === 'EADDRINUSE' ? Error('本机端口 ' + port + ' 正在使用') : e))
    server.listen(port, '127.0.0.1', () => {
      const url = 'http://127.0.0.1:' + server.address().port
      log('Vibe Video Studio   ' + url + '   工程 ' + root + '   Ctrl+C 停止')
      resolve({ server, url, root })
    })
  }))
}

// `node server.js [project-dir]` still works; `vvs open` is the usual entry point.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  startServer({ project: process.argv[2] || '.', port: Number(process.env.PORT || 4317) }).catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
