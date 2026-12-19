// Fast checks that need no browser: project model, CLI and server routing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { validate, cutLayer, at, indexScenes, parseTime, splitLayer } from '../src/model.js'
import { startServer } from '../server.js'

const example = 'examples/minimal'
const project = validate(JSON.parse(fs.readFileSync(example + '/project.json')))
assert.equal(indexScenes(project).total, 270)

// Keyframes survive a cut and keep interpolating linearly.
const layer = { ...project.scenes[0].layers[1], keys: [{ x: 0, t: 0 }, { x: 300, t: 30 }] }
assert.equal(at(cutLayer(layer, 10, 80), 5).x, 150)

// Validation errors name the object that failed.
const broken = structuredClone(project)
broken.scenes[1].layers[1].w = -1
assert.throws(() => validate(broken), /图层 B01\/B01-sim/)
const badRef = { ...structuredClone(project), reference: 'missing.mp4' }
assert.throws(() => validate(badRef), /reference/)
console.log('Model: validation, cuts and keyframes OK')

for (const [raw, frame] of [
  ['00:10:00', 300],
  ['00:10:05', 305],
  ['1:10', 2100],
  ['10', 300],
  ['2.5', 75],
  ['10s', 300],
  ['300f', 300],
  ['1分10秒5帧', 2105],
  ['10秒', 300],
  ['+15f', 115],
  ['-1s', 70],
  ['00：10：00', 300],
])
  assert.equal(parseTime(raw, 100), frame, raw)
for (const raw of ['', 'abc', '10x', '1:2:3:4']) assert(Number.isNaN(parseTime(raw)), raw)
const clip = { id: 'v', name: '实机', type: 'video', in: 10, out: 70, offset: 30, speed: 1.5, fadeIn: 5, fadeOut: 6 }
const [first, second] = splitLayer(clip, 30)
assert.deepEqual([first.in, first.out, second.in, second.out], [10, 30, 30, 70])
assert.equal(second.offset, 60)
assert.equal(first.fadeIn, 5)
assert.equal(first.fadeOut, undefined)
assert.equal(second.fadeIn, undefined)
assert.equal(second.fadeOut, 6)
assert.notEqual(second.id, first.id)
assert.equal(splitLayer(clip, 10), null)
assert.equal(splitLayer(clip, 70), null)
console.log('Time parsing and layer split OK')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vvs-unit-'))
try {
  const cli = (...args) => execFileSync(process.execPath, ['cli/vvs.js', ...args], { encoding: 'utf8' })
  cli('init', tmp + '/blank', '--name', 'Blank')
  assert.match(cli('validate', tmp + '/blank'), /工程有效/)
  assert.match(cli('info', example), /B02/)
  // setup owns only its marked block in AGENTS.md and is idempotent.
  assert.match(fs.readFileSync(tmp + '/blank/AGENTS.md', 'utf8'), /vvs context/)
  assert.equal(fs.readFileSync(tmp + '/blank/CLAUDE.md', 'utf8'), '@AGENTS.md\n')
  fs.writeFileSync(tmp + '/blank/AGENTS.md', '# My notes\n\n' + fs.readFileSync(tmp + '/blank/AGENTS.md', 'utf8'))
  assert.equal(cli('setup', tmp + '/blank'), '')
  assert.match(fs.readFileSync(tmp + '/blank/AGENTS.md', 'utf8'), /^# My notes[\s\S]*vvs:end -->\n$/)
  console.log('CLI: init, validate, info, setup OK')

  const { server, url } = await startServer({ project: example, port: 0, log: () => {} })
  try {
    const get = (p) => fetch(url + p)
    const api = await (await get('/api/project')).json()
    assert.equal(api.project.name, 'Minimal Example')
    assert.equal(api.folder, 'minimal')
    assert.equal((await get('/')).status, 200)
    assert.equal((await get('/src/app.js')).status, 200)
    assert.equal((await get('/codec.js')).status, 200)
    assert.equal((await get('/media/sim.mp4')).headers.get('content-type'), 'video/mp4')
    assert.equal((await get('/media/..%2F..%2F..%2Fserver.js')).status, 404)
    assert.equal((await get('/server.js')).status, 404)
    assert.equal((await fetch(url + '/api/save', { method: 'POST', body: '{}' })).status, 403)
    console.log('Server: UI from studio, files from project, writes guarded OK')
  } finally {
    server.close()
  }

  // A copy of the example: external writes are announced, context posts land in .studio/.
  const copy = tmp + '/copy'
  fs.cpSync(example, copy, { recursive: true })
  const live = await startServer({ project: copy, port: 0, log: () => {} })
  try {
    const events = await fetch(live.url + '/api/events')
    const reader = events.body.getReader()
    const next = async () => {
      let text = ''
      while (!text.includes('event: project')) text += new TextDecoder().decode((await reader.read()).value)
      return JSON.parse(text.split('data: ')[1])
    }
    const edited = JSON.parse(fs.readFileSync(copy + '/project.json'))
    edited.name = 'Edited by agent'
    fs.writeFileSync(copy + '/project.json', JSON.stringify(edited))
    const { revision } = await Promise.race([next(), new Promise((_, no) => setTimeout(() => no(Error('no event')), 3000))])
    assert.equal(revision, (await (await fetch(live.url + '/api/project')).json()).revision)
    reader.cancel()
    const post = (body, headers = {}) =>
      fetch(live.url + '/api/context', { method: 'POST', body, headers: { 'X-Studio': 'vvs', Origin: live.url, ...headers } })
    assert.equal((await post(JSON.stringify({ scene: { id: 'B01' } }))).status, 200)
    assert.equal(JSON.parse(fs.readFileSync(copy + '/.studio/context.json')).scene.id, 'B01')
    assert.match(cli('context', copy), /"B01"/)
    // Marks round-trip through the API and the CLI, and CLI edits are announced to editors.
    const mark = { id: 'm1', scene: 'B02', frame: 12, x: 400, y: 300, note: '箭头指这里' }
    const putMarks = (marks) =>
      fetch(live.url + '/api/marks', { method: 'POST', body: JSON.stringify({ marks }), headers: { 'X-Studio': 'vvs', Origin: live.url } })
    assert.equal((await putMarks([mark, { ...mark, id: 'm2', w: 100, h: 50 }])).status, 200)
    assert.equal((await (await fetch(live.url + '/api/marks')).json()).marks.length, 2)
    const listed = JSON.parse(cli('marks', copy))
    assert.equal(listed[0].timecode, '00:07:12')
    const markEvents = (await fetch(live.url + '/api/events')).body.getReader()
    cli('marks', copy, '--remove', 'm1')
    let text = ''
    const deadline = Date.now() + 3000
    while (!text.includes('event: marks') && Date.now() < deadline) text += new TextDecoder().decode((await markEvents.read()).value)
    assert.match(text, /event: marks/)
    markEvents.cancel()
    assert.deepEqual((await (await fetch(live.url + '/api/marks')).json()).marks.map((m) => m.id), ['m2'])
    cli('marks', '--clear', copy)
    assert.deepEqual(JSON.parse(cli('marks', copy)), [])
    console.log('Live sync events, shared context, marks OK')
  } finally {
    live.server.close()
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
