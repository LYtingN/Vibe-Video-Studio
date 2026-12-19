// Fast checks that need no browser: project model, CLI and server routing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { validate, cutLayer, at, indexScenes } from '../src/model.js'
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vvs-unit-'))
try {
  const cli = (...args) => execFileSync(process.execPath, ['cli/vvs.js', ...args], { encoding: 'utf8' })
  cli('init', tmp + '/blank', '--name', 'Blank')
  assert.match(cli('validate', tmp + '/blank'), /工程有效/)
  assert.match(cli('info', example), /B02/)
  console.log('CLI: init, validate, info OK')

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
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
