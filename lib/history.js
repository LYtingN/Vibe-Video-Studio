// Version history of project.json in a private git repo at .studio/history.git.
// Only project.json is ever added: media stay out of git, and the person's own repo is untouched.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const gitDir = (root) => path.join(root, '.studio', 'history.git')
const run = (root, args) =>
  new Promise((ok, no) =>
    execFile(
      'git',
      ['--git-dir', gitDir(root), '--work-tree', root, ...args],
      { cwd: root, maxBuffer: 64 * 1024 * 1024 },
      (e, out) => (e ? no(e) : ok(out)),
    ),
  )
let gitFound
export async function available() {
  gitFound ??= await new Promise((ok) => execFile('git', ['--version'], (e) => ok(!e)))
  return gitFound
}
async function ensure(root) {
  if (!(await available())) return false
  if (fs.existsSync(path.join(gitDir(root), 'HEAD'))) return true
  fs.mkdirSync(gitDir(root), { recursive: true })
  await run(root, ['init', '-q'])
  for (const [k, v] of [
    ['user.name', 'Vibe Video Studio'],
    ['user.email', 'studio@localhost'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
  ])
    await run(root, ['config', k, v])
  return true
}

// Commit project.json when it differs from the last version; returns the short revision or null.
// Commits from one process are serialized; a retry covers another vvs process holding the index lock.
const queues = new Map()
export function commit(root, message) {
  const job = (queues.get(root) || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if (!(await ensure(root))) return null
      for (let attempt = 0; ; attempt++)
        try {
          await run(root, ['add', '--', 'project.json'])
          const changed = await run(root, ['diff', '--cached', '--quiet']).then(
            () => false,
            () => true,
          )
          if (!changed) return null
          await run(root, ['commit', '-q', '-m', message])
          return (await run(root, ['rev-parse', '--short', 'HEAD'])).trim()
        } catch (e) {
          if (attempt >= 2) throw e
          await new Promise((r) => setTimeout(r, 200))
        }
    })
  queues.set(root, job)
  return job
}

export async function log(root, limit = 200) {
  if (!(await ensure(root))) return []
  const out = await run(root, ['log', '-n', String(limit), '--format=%h%x1f%ct%x1f%s', '--', 'project.json']).catch(
    () => '',
  )
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [rev, time, message] = line.split('\x1f')
      return { rev, time: +time * 1000, message }
    })
}

export async function show(root, rev) {
  if (!/^[0-9a-f]{4,40}$/.test(rev)) throw Error('无效的版本号 ' + rev)
  return JSON.parse(await run(root, ['show', rev + ':project.json']))
}

// The label of the agent turn in progress, written by the prompt hook, names external edits.
export function turnLabel(root) {
  try {
    const turn = JSON.parse(fs.readFileSync(path.join(root, '.studio', 'turn.json'), 'utf8'))
    return turn.prompt ? 'agent：' + turn.prompt.replace(/\s+/g, ' ').slice(0, 80) : 'agent 修改'
  } catch {
    return '外部修改'
  }
}
