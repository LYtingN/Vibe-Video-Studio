// Fast checks that need no browser: project model, CLI and server routing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { validate, cutLayer, at, indexScenes, parseTime, splitLayer, setSpeed, stretchLayer, setSceneSpeed } from '../src/model.js'
import { startServer } from '../server.js'

const example = 'examples/minimal'
const project = validate(JSON.parse(fs.readFileSync(example + '/project.json')))
assert.equal(indexScenes(project).total, 330)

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

// Speed in 'range' mode keeps the source frames shown; keyframes stretch with the layer.
const clip2 = { in: 10, out: 70, speed: 1, offset: 0, keys: [{ t: 10, x: 0 }, { t: 70, x: 1 }, { t: 0, x: 5 }] }
setSpeed(clip2, 1.5)
assert.deepEqual([clip2.in, clip2.out, clip2.speed], [10, 50, 1.5])
assert.deepEqual(clip2.keys.map((k) => k.t), [10, 50, 0])
setSpeed(clip2, 3, 'length')
assert.deepEqual([clip2.out, clip2.speed], [50, 3])
// Dragging the end to 130 frames from a 60-frame, 1x base gives 0.5x.
const base = { in: 10, out: 70, speed: 1, keys: [{ t: 40 }] }
const stretched = stretchLayer({ ...base }, base, 130)
assert.deepEqual([stretched.out, stretched.speed, stretched.keys[0].t], [130, 0.5, 70])
// The fastest whole-frame length within 16x: 60 source frames in 4 frames is 15x.
assert.equal(stretchLayer({ ...base }, base, 11).speed, 15)
console.log('Layer speed and stretch OK')

// Scene speed: 2x halves the scene and every layer's timing; media play twice as fast, so each
// output frame still shows the same source moment. Going back to 1x restores the timing.
const sceneA = {
  n: 120,
  layers: [
    { id: 'v', type: 'video', in: 0, out: 120, offset: 30, speed: 1.5 },
    { id: 't', type: 'text', in: 20, out: 100, fadeIn: 10, keys: [{ t: 20 }, { t: 60 }] },
  ],
}
const sourceAt = (l, t) => l.offset + (t - l.in) * l.speed
const before = sourceAt(sceneA.layers[0], 80)
setSceneSpeed(sceneA, 2)
assert.deepEqual([sceneA.n, sceneA.speed, sceneA.layers[0].speed], [60, 2, 3])
assert.equal(sourceAt(sceneA.layers[0], 40), before)
assert.deepEqual([sceneA.layers[1].in, sceneA.layers[1].out, sceneA.layers[1].fadeIn], [10, 50, 5])
assert.deepEqual(sceneA.layers[1].keys.map((k) => k.t), [10, 30])
setSceneSpeed(sceneA, 1)
assert.deepEqual([sceneA.n, sceneA.speed, sceneA.layers[1].in, sceneA.layers[0].speed], [120, undefined, 20, 1.5])
console.log('Scene speed OK')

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
  fs.rmSync(copy + '/.studio', { recursive: true, force: true })
  const live = await startServer({ project: copy, port: 0, log: () => {} })
  try {
    const events = await fetch(live.url + '/api/events')
    const reader = events.body.getReader()
    const next = async () => {
      let text = ''
      while (!/event: project\ndata: .*\n/.test(text)) text += new TextDecoder().decode((await reader.read()).value)
      return JSON.parse(text.match(/event: project\ndata: (.*)\n/)[1])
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

    // Every version of project.json lands in the history, labelled by who changed it.
    const listHistory = async () => (await (await fetch(live.url + '/api/history')).json()).entries
    for (let i = 0; !(await listHistory()).some((e) => e.message === '外部修改'); i++) {
      assert(i < 30, 'external edit was not committed')
      await new Promise((r) => setTimeout(r, 100))
    }
    const entries = await listHistory()
    assert.deepEqual(entries.map((e) => e.message), ['外部修改', '打开工程'])
    const first = (await (await fetch(live.url + '/api/history/' + entries[1].rev)).json()).project
    assert.equal(first.name, 'Minimal Example')
    console.log('Version history API OK')
  } finally {
    live.server.close()
  }

  // Hooks: setup merges into existing settings, prompts carry the editor state and name the turn,
  // a broken project.json after an edit is reported back with exit code 2.
  const proj = tmp + '/hooked'
  fs.cpSync(example, proj, { recursive: true })
  fs.rmSync(proj + '/.studio', { recursive: true, force: true })
  fs.mkdirSync(proj + '/.claude')
  const mine = { type: 'command', command: 'echo mine' }
  fs.writeFileSync(proj + '/.claude/settings.json', JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [mine] }] } }))
  cli('setup', proj)
  cli('setup', proj)
  const settings = JSON.parse(fs.readFileSync(proj + '/.claude/settings.json'))
  assert.equal(settings.model, 'x')
  assert.deepEqual(settings.hooks.Stop[0].hooks[0], mine)
  assert.equal(settings.hooks.UserPromptSubmit.length, 1)
  assert.match(settings.hooks.PostToolUse[0].hooks[0].command, /vvs\.js" hook edited$/)
  assert.equal(JSON.parse(fs.readFileSync(proj + '/.codex/hooks.json')).hooks.PostToolUse[0].matcher, 'Bash|apply_patch')
  const hook = (event, payload) =>
    spawnSync(process.execPath, ['cli/vvs.js', 'hook', event], { input: JSON.stringify({ cwd: proj, ...payload }), encoding: 'utf8' })
  fs.mkdirSync(proj + '/.studio', { recursive: true })
  const pin = { id: 'm1', scene: 'B02', frame: 12, x: 400, y: 300, note: '箭头指这里' }
  fs.writeFileSync(proj + '/.studio/marks.json', JSON.stringify({ marks: [pin] }))
  const prompt = hook('prompt', { prompt: '箭头指到标记 1' })
  assert.equal(prompt.status, 0)
  assert.match(prompt.stdout, /m1 B02 第 12 帧（00:07:12） 点 \(400, 300\)「箭头指这里」/)
  const edited = JSON.parse(fs.readFileSync(proj + '/project.json'))
  edited.scenes[2].layers[1].x = 720
  fs.writeFileSync(proj + '/project.json', JSON.stringify(edited))
  assert.equal(hook('edited', {}).status, 0)
  edited.scenes[2].layers[1].w = -1
  fs.writeFileSync(proj + '/project.json', JSON.stringify(edited))
  const broken = hook('edited', {})
  assert.equal(broken.status, 2)
  assert.match(broken.stderr, /图层 B02\/B02-arrow/)
  edited.scenes[2].layers[1].w = 220
  fs.writeFileSync(proj + '/project.json', JSON.stringify(edited))
  hook('prompt', { prompt: '下一步' })
  const log = cli('history', proj)
  assert.match(log, /agent：箭头指到标记 1/)
  const rev = log.trim().split('\n').at(-1).split(' ')[0]
  assert.match(cli('history', proj, '--diff', rev), /B02 \/ 跟随箭头：x 600 → 720/)
  cli('restore', proj, '--to', rev)
  assert.equal(JSON.parse(fs.readFileSync(proj + '/project.json')).scenes[2].layers[1].x, 600)
  console.log('Hooks, turn labels, history diff and restore OK')

  // Generated media: regen reruns the recorded command and refreshes the asset's size and length.
  const generated = JSON.parse(fs.readFileSync(proj + '/project.json'))
  generated.library.push({ file: 'generated/copy.mp4', type: 'video', w: 1, h: 1, frames: 1, generated: { by: 'mkdir -p media/generated && cp media/sim.mp4 media/generated/copy.mp4' } })
  fs.writeFileSync(proj + '/project.json', JSON.stringify(generated))
  assert.match(spawnSync(process.execPath, ['cli/vvs.js', 'validate', proj], { encoding: 'utf8' }).stderr, /vvs regen --file generated\/copy.mp4/)
  cli('regen', proj)
  const regenerated = JSON.parse(fs.readFileSync(proj + '/project.json')).library.at(-1)
  assert.deepEqual([regenerated.w, regenerated.h, regenerated.frames], [1280, 720, 120])
  // A code layer pointing at a missing module is caught before the editor tries to load it.
  generated.scenes[0].layers.push({ id: 'ghost', type: 'code', name: 'x', src: 'components/missing.js', x: 0, y: 0, w: 10, h: 10, in: 0, out: 10, opacity: 1, angle: 0 })
  generated.library = JSON.parse(fs.readFileSync(proj + '/project.json')).library
  fs.writeFileSync(proj + '/project.json', JSON.stringify(generated))
  assert.match(spawnSync(process.execPath, ['cli/vvs.js', 'validate', proj], { encoding: 'utf8' }).stderr, /缺少组件 components\/missing.js/)
  console.log('Generated media regen, component checks OK')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
