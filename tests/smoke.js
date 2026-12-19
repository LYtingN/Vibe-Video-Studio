// End-to-end check in headless Chrome against a temporary copy of examples/minimal.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import { spawn, execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import path from 'node:path'
import { validate } from '../src/model.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vvs-smoke-'))
fs.cpSync('examples/minimal', dir, { recursive: true })
fs.rmSync(dir + '/exports', { recursive: true, force: true })
fs.rmSync(dir + '/backups', { recursive: true, force: true })
fs.rmSync(dir + '/.studio', { recursive: true, force: true })
const port = String(20000 + Math.floor(Math.random() * 20000))
const server = spawn(process.execPath, ['server.js', dir], { env: { ...process.env, PORT: port } })
let browser, page
try {
  await new Promise((ok, no) => {
    server.stdout.once('data', ok)
    server.once('exit', no)
  })
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  page = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e)
    console.log(e)
  })
  page.on('console', (v) => {
    if (v.type() !== 'error') return
    console.log(v.text().slice(0, 150))
    if (v.text().includes('[组件]')) errors.push(v.text())
  })
  page.on('dialog', (d) => d.accept())
  await page.goto('http://127.0.0.1:' + port + '/#B01')
  const loc = (s) => page.locator(s).first()
  const click = (s) => loc(s).click()
  const cmd = (s) => click('[data-do="' + s + '"]')
  const read = (s) => loc(s).innerText()
  const canvas = loc('#canvas')
  // B01 has a white background, so a painted canvas reads non-black at the corner.
  await page.waitForFunction(
    () => document.querySelector('canvas').getContext('2d').getImageData(10, 10, 1, 1).data[0] > 0,
  )

  const paragraph = 'This work was supported by project MMT-p8-26. We thank Dr. Liu for the discussions and help.'
  const [wide, narrow] = await page.evaluate(async (text) => {
    const { paint } = await import('/src/render.js')
    return [530, 350].map((w) => {
      const ctx = document.createElement('canvas').getContext('2d')
      const lines = []
      ctx.fillText = (word, x, y) => {
        const point = ctx.getTransform().transformPoint(new DOMPoint(x, y))
        if (point.y !== lines.at(-1)?.y) lines.push({ y: point.y, left: point.x, words: [] })
        lines.at(-1).words.push(word)
        lines.at(-1).right = point.x + ctx.measureText(word).width
      }
      paint(ctx, { type: 'text', text, align: 'justify', font: 'Arial', size: 30, weight: 400,
        x: 0, y: 0, w, h: 400, in: 0, out: 30, opacity: 1, angle: 0 }, 0)
      return { w, lines }
    })
  }, paragraph)
  assert(narrow.lines.length > wide.lines.length)
  for (const { w, lines } of [wide, narrow]) {
    assert.equal(lines.flatMap((l) => l.words).join(' ').replace(/\s+/g, ' '), paragraph)
    assert(lines.every((l) => Math.abs(l.left) < 0.01 && l.right <= w + 0.01))
    assert(lines.slice(0, -1).every((l) => Math.abs(l.right - w) < 0.01))
    assert(lines.at(-1).right < w)
  }
  const runs = await page.evaluate(async () => {
    const { paint } = await import('/src/render.js')
    const ctx = document.createElement('canvas').getContext('2d')
    const result = []
    ctx.fillText = (text, x, y) => {
      const point = ctx.getTransform().transformPoint({ x, y })
      result.push({ text, x: point.x, y: point.y, width: ctx.measureText(text).width })
    }
    paint(ctx, {
      type: 'text', text: 'First^{1,2,4,5}, Second^{3}', font: 'Arial', weight: 500, size: 40,
      x: 0, y: 0, w: 180, h: 64, angle: 0, opacity: 1, align: 'left', naturalFit: true,
    }, 0)
    return result
  })
  assert.deepEqual(runs.map((r) => r.text), ['First', '1,2,4,5', ', Second', '3'])
  assert(runs[1].x > runs[0].width && runs[1].y < runs[0].y)
  assert(runs[2].y === runs[0].y && runs[3].y === runs[1].y)
  assert(runs[3].x + runs[3].width <= 181)
  console.log('Text layout: justify, affiliations superscripts, fit OK')

  // Drag the B01 heading, undo/redo, then keyframe it across two frames.
  const rect = await canvas.boundingBox()
  const x = rect.x + rect.width * 0.5,
    y = rect.y + rect.height * 0.153
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y + 15, { steps: 6 })
  await page.mouse.up()
  assert.equal(await loc('textarea').inputValue(), 'Same policy, sim and real')
  const pos = +(await loc('[data-prop="x"]').inputValue())
  assert(pos > 60)
  await cmd('undo')
  assert.equal(await loc('[data-prop="x"]').inputValue(), '60')
  await cmd('redo')
  assert.equal(+(await loc('[data-prop="x"]').inputValue()), pos)
  await loc('textarea').fill('Same policy, QA')
  await page.keyboard.press('Tab')
  await cmd('key')
  await cmd('forth')
  await cmd('forth')
  await loc('[data-prop=x]').fill('600')
  await page.keyboard.press('Enter')
  await cmd('back')
  assert.equal(+(await loc('[data-prop=x]').inputValue()), (pos + 600) / 2)
  await cmd('save')
  await page.waitForSelector('#status:not(.dirty)')
  const p = validate(JSON.parse(fs.readFileSync(dir + '/project.json')))
  const heading = p.scenes[1].layers.find((l) => l.id === 'B01-heading')
  assert.equal(heading.text, 'Same policy, QA')
  assert.equal(heading.keys.length, 2)
  await page.reload()
  await click('[data-tab=layers]')
  await click('#list [data-layer="B01-heading"]')
  assert.equal(await loc('textarea').inputValue(), 'Same policy, QA')
  console.log('Drag, undo/redo, keyframe interpolation, save + reload OK')

  // The editor shares what is selected; an agent reads it from .studio/context.json.
  const contextFile = dir + '/.studio/context.json'
  const readContext = () => (fs.existsSync(contextFile) ? JSON.parse(fs.readFileSync(contextFile)) : {})
  for (let i = 0; readContext().selection?.text !== 'Same policy, QA'; i++) {
    assert(i < 40, 'context.json was not written')
    await page.waitForTimeout(100)
  }
  assert.equal(readContext().scene.id, 'B01')
  assert.equal(readContext().selection.id, 'B01-heading')
  console.log('Shared context OK')

  // An agent edits project.json: a clean editor reloads, and the edit can be undone.
  const agentWrite = (name) => {
    const data = JSON.parse(fs.readFileSync(dir + '/project.json'))
    data.scenes[1].layers.find((l) => l.id === 'B01-heading').name = name
    fs.writeFileSync(dir + '/project.json', JSON.stringify(data, null, 2))
  }
  const layerName = () => read('#list [data-layer="B01-heading"]')
  agentWrite('Agent heading')
  await page.waitForFunction(() => document.querySelector('#list [data-layer="B01-heading"]')?.textContent.includes('Agent heading'))
  await cmd('undo')
  assert.match(await layerName(), /标题/)
  // With unsaved edits the editor asks which version to keep.
  agentWrite('Agent heading 2')
  await page.waitForSelector('#modal [data-do=syncLoad]')
  await cmd('syncLoad')
  assert.match(await layerName(), /Agent heading 2/)
  await page.waitForSelector('#status:not(.dirty)')
  console.log('Live sync from external edits OK')

  // ⌘/Ctrl + wheel zooms the timeline, sashes resize panels, the theme toggles.
  const zoomBefore = +(await page.inputValue('#zoom'))
  const area = await loc('#scroll').boundingBox()
  await page.mouse.move(area.x + area.width / 2, area.y + 40)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -300)
  await page.keyboard.up('Control')
  assert(+(await page.inputValue('#zoom')) > zoomBefore)
  const width = (await loc('#inspector').boundingBox()).width
  const sash = await loc('[data-sash=right]').boundingBox()
  await page.mouse.move(sash.x + 3, sash.y + 200)
  await page.mouse.down()
  await page.mouse.move(sash.x - 77, sash.y + 200, { steps: 5 })
  await page.mouse.up()
  assert(Math.abs((await loc('#inspector').boundingBox()).width - width - 80) < 3)
  const theme = await page.evaluate(() => document.documentElement.dataset.theme)
  await cmd('theme')
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.theme), theme)
  console.log('Wheel zoom, panel resize and theme toggle OK')

  // Marks: click drops a numbered point (with an optional note), a drag drops a box.
  const marksFile = dir + '/.studio/marks.json'
  const readMarks = () => (fs.existsSync(marksFile) ? JSON.parse(fs.readFileSync(marksFile)).marks : [])
  const until = async (check, what) => {
    for (let i = 0; !check(); i++) {
      assert(i < 40, what)
      await page.waitForTimeout(100)
    }
  }
  await cmd('mark')
  assert(await loc('#screen.marking').isVisible())
  const view = await canvas.boundingBox()
  await page.mouse.click(view.x + view.width * 0.25, view.y + view.height * 0.6)
  await loc('.marknote').fill('机器人的脚')
  await page.keyboard.press('Enter')
  await page.mouse.move(view.x + view.width * 0.6, view.y + view.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(view.x + view.width * 0.8, view.y + view.height * 0.5, { steps: 5 })
  await page.mouse.up()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  assert(!(await loc('#screen.marking').count()))
  await until(() => readMarks().length === 2 && readMarks()[0].note, 'marks.json was not written')
  const [pin, region] = readMarks()
  assert.equal(pin.note, '机器人的脚')
  assert(Math.abs(pin.x - 480) < 4 && Math.abs(pin.y - 648) < 4 && pin.w == null)
  assert(Math.abs(region.w - 384) < 6 && Math.abs(region.h - 216) < 6)
  assert.equal(await page.locator('#marks .mark').count(), 2)
  await until(() => readContext().marks?.length === 2, 'marks missing from context.json')
  assert.equal(readContext().marks[1].kind, 'box')
  // An agent resolves a mark from the terminal; the editor drops it.
  execFileSync(process.execPath, ['cli/vvs.js', 'marks', dir, '--remove', 'm1'])
  await page.waitForFunction(() => document.querySelectorAll('#marks .mark').length === 1)
  const markShot = JSON.parse(execFileSync(process.execPath, ['cli/vvs.js', 'render', dir, '--mark', 'm2'], { encoding: 'utf8' }))
  assert.equal(fs.readFileSync(markShot.file).readUInt32BE(16), 1280)
  assert.equal(markShot.frames[0].local, region.frame)
  await cmd('clearMarks')
  await until(() => readMarks().length === 0, 'marks were not cleared')
  console.log('Marks: point with note, box, context, CLI removal, render OK')

  // Code components: the inspector is built from the module's params, edits land in layer.props,
  // and editing a component file on disk reloads it in the open editor.
  await click('[data-tab=scenes]')
  await click('[data-scene=C01]')
  await click('[data-tab=layers]')
  await click('#list [data-layer="C01-count"]')
  await loc('[data-prop="param:to"]').fill('50')
  await page.keyboard.press('Enter')
  await cmd('save')
  await page.waitForSelector('#status:not(.dirty)')
  const counter = JSON.parse(fs.readFileSync(dir + '/project.json')).scenes.find((s) => s.id === 'C01').layers.find((l) => l.id === 'C01-count')
  assert.equal(counter.props.to, 50)
  await click('[data-tab=scenes]')
  await click('[data-scene=B01]')
  await click('[data-tab=layers]')
  await click('#list [data-layer="B01-curve"]')
  const componentFile = dir + '/components/success-curve.js'
  fs.writeFileSync(componentFile, fs.readFileSync(componentFile, 'utf8').replace("label: '标题'", "label: '图表标题'"))
  await page.waitForFunction(() => [...document.querySelectorAll('#inspector .field span')].some((s) => s.textContent === '图表标题'))
  console.log('Component params, save and hot reload OK')

  await cmd('rect')
  await cmd('copy')
  await cmd('delete')
  await cmd('arrow')
  await cmd('ellipse')
  await cmd('text')
  await page.keyboard.type('TEST')
  await page.keyboard.press('Escape')
  await cmd('split')
  await click('[name=splitTarget][value=scene]')
  await cmd('doSplit')
  assert.equal(await read('#count'), '5')
  await cmd('undo')
  assert.equal(await read('#count'), '4')
  await click('[data-tab=scenes]')
  await click('[data-scene=B01]')
  await cmd('hideScene')
  assert.equal(await read('#count'), '3')
  assert.match(await read('#sceneTag'), /^B02/)
  await click('[data-do=restoreScene][data-for=B01]')
  assert.equal(await read('#count'), '4')
  console.log('Overlays, split, hide and restore scenes OK')

  await click('[data-scene=B02]')
  await cmd('play')
  await page.waitForTimeout(600)
  await cmd('play')
  assert(await loc('[data-do="compare"]').isHidden())
  await click('[data-tab=layers]')
  await click('#list [data-layer="B02-video"]')
  await cmd('replace')
  await click('.asset[data-asset="0"]')
  await cmd('use-replace')
  assert.equal(await read('.source'), p.library[0].file)
  await cmd('undo')
  await loc('#importer').setInputFiles(dir + '/media/lab-logo.png')
  await page.waitForSelector('.assets .asset:nth-child(4)')
  console.log('Playback, hidden reference button, replace and import OK')

  // Split the selected video layer at a typed time: 00:07:10 is frame 10 of B02.
  await click('[data-tab=layers]')
  await click('#list [data-layer="B02-video"]')
  await page.keyboard.press('s')
  await loc('#splitAt').fill('00:07:10')
  assert.match(await read('#splitHint'), /B02 第 10 帧/)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('#list .layeritem').length === 5)
  assert.equal(await read('#clock'), '00:07:10')
  assert.equal(await loc('[data-prop=in]').inputValue(), '10')
  console.log('Split a layer at a typed timecode OK')

  // Drag the arrow's last keyframe (frame 59) back to frame 40; undo puts it back.
  await click('#list [data-layer="B02-arrow"]')
  await cmd('fit')
  const diamond = await loc('.current.block .diamond[data-k="59"]').boundingBox()
  const unit = await page.evaluate(async () => (await import('/src/timeline.js')).unit)
  await page.mouse.move(diamond.x + diamond.width / 2, diamond.y + diamond.height / 2)
  await page.mouse.down()
  await page.mouse.move(diamond.x + diamond.width / 2 - 19 * unit, diamond.y + diamond.height / 2, { steps: 6 })
  await page.mouse.up()
  await page.waitForSelector('.current.block .diamond[data-k="40"]')
  assert.equal(await read('#clock'), '00:08:10')
  await cmd('undo')
  await page.waitForSelector('.current.block .diamond[data-k="59"]')
  console.log('Drag a keyframe on the timeline OK')

  // Clicking a timeline bar selects it and leaves the playhead alone; Shift adds to the selection.
  const barCenter = async (id) => {
    const r = await loc('.block[data-id="' + id + '"]').boundingBox()
    return [r.x + r.width / 2, r.y + r.height / 2]
  }
  const clockBefore = await read('#clock')
  await page.mouse.click(...(await barCenter('B02-speed')))
  assert.equal(await read('#clock'), clockBefore)
  assert.equal(await loc('[data-prop=name]').inputValue(), '倍速标签')
  await page.keyboard.down('Shift')
  await page.mouse.click(...(await barCenter('B02-ring')))
  await page.keyboard.up('Shift')
  assert.equal(await read('#clock'), clockBefore)
  assert.equal(await page.locator('.block.picked').count(), 1)
  assert(await loc('.multi').isVisible())
  // Both move together on the canvas.
  await click('[data-tab=layers]')
  const view2 = await canvas.boundingBox()
  const ringX = view2.x + ((1340 + 100) / 1920) * view2.width,
    ringY = view2.y + ((330 + 100) / 1080) * view2.height
  await page.mouse.move(ringX, ringY)
  await page.mouse.down()
  await page.mouse.move(ringX + 50, ringY, { steps: 5 })
  await page.mouse.up()
  await cmd('save')
  await page.waitForSelector('#status:not(.dirty)')
  const b02 = JSON.parse(fs.readFileSync(dir + '/project.json')).scenes.find((s) => s.id === 'B02').layers
  const moved = (id) => b02.find((l) => l.id === id)
  assert(moved('B02-ring').x > 1340 && moved('B02-speed').x > 1560)
  // Delete removes the whole group; undo brings it back.
  await page.keyboard.press('Delete')
  assert.equal(await page.locator('#list .layeritem').count(), 3)
  await cmd('undo')
  assert.equal(await page.locator('#list .layeritem').count(), 5)
  console.log('Timeline click keeps playhead, multi-select, group move and delete OK')

  // Speed: presets keep the source range (length follows); ⌥-dragging the end stretches the clip.
  await click('#list [data-layer="B02-video"]')
  await click('[data-do=setSpeed][data-v="0.5"]')
  assert.equal(await loc('[data-prop=speed]').inputValue(), '0.5')
  assert.equal(await loc('[data-prop=out]').inputValue(), '30')
  assert.equal(await read('.block[data-id="B02-video"] .speed'), '0.5×')
  await cmd('fit')
  const handle2 = await loc('.block[data-id="B02-video"] [data-trim=out]').boundingBox()
  const unit2 = await page.evaluate(async () => (await import('/src/timeline.js')).unit)
  await page.mouse.move(handle2.x + handle2.width / 2, handle2.y + handle2.height / 2)
  await page.keyboard.down('Alt')
  await page.mouse.down()
  await page.mouse.move(handle2.x + handle2.width / 2 + 10 * unit2, handle2.y + handle2.height / 2, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  assert.equal(await loc('[data-prop=out]').inputValue(), '40')
  assert.equal(await read('.block[data-id="B02-video"] .speed'), '0.375×')
  console.log('Clip speed presets and stretch OK')

  await cmd('export')
  await loc('#extent').selectOption('scene')
  await loc('#quality').selectOption('720')
  await loc('#fps').selectOption('60')
  await loc('#exportName').fill('B02-60fps')
  await cmd('render')
  await page.waitForSelector('.dlgbody a', { timeout: 25000 })
  const film = dir + '/exports/' + fs.readdirSync(dir + '/exports')[0]
  const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', film])).streams[0]
  assert.equal(meta.height, 720)
  assert.equal(meta.r_frame_rate, '60/1')
  assert.equal(+meta.nb_frames, p.scenes.find((s) => s.id === 'B02').n * 2)
  assert.match(path.basename(film), /^B02-60fps-/)
  console.log('Scene MP4 export', meta.width, meta.height, meta.nb_frames, 'frames OK')
  assert.deepEqual(errors, [])

  await page.keyboard.press('Escape')
  // Media dragged from the library: onto the canvas at the current frame, onto a track at a frame.
  await click('[data-tab=scenes]')
  await click('[data-scene=A01]')
  await cmd('fit')
  await click('[data-tab=media]')
  const a01Bars = () => page.locator('.block[data-owner="A01"]').count()
  const barsBefore = await a01Bars()
  const simTile = loc('.asset[title="sim.mp4"]')
  await simTile.dragTo(loc('#stage'), { targetPosition: { x: 120, y: 120 } })
  await page.waitForFunction((n) => document.querySelectorAll('.block[data-owner="A01"]').length === n + 1, barsBefore)
  const unit3 = await page.evaluate(async () => (await import('/src/timeline.js')).unit)
  await simTile.dragTo(loc('#scroll'), { targetPosition: { x: 30 * unit3 + 1, y: 76 + 31 * 2 + 10 } })
  await page.waitForFunction((n) => document.querySelectorAll('.block[data-owner="A01"]').length === n + 2, barsBefore)
  assert.equal(await loc('[data-prop=in]').inputValue(), '30')
  console.log('Drag media onto canvas and timeline OK')

  // Box selection on the tracks selects every bar the rectangle touches.
  const tracks = await loc('#scroll').boundingBox()
  await page.mouse.move(tracks.x + 3 * unit3, tracks.y + 80)
  await page.mouse.down()
  await page.mouse.move(tracks.x + 85 * unit3, tracks.y + 76 + 31 * 4 + 5, { steps: 6 })
  await page.mouse.up()
  assert((await page.locator('.block:is(.picked, .current)[data-owner="A01"]').count()) >= 3)
  assert(await loc('.multi').isVisible())
  // With Shift, a box can start on a bar, since busy timelines have no empty space.
  await page.keyboard.press('Escape')
  const firstBar = await loc('.block[data-owner="A01"]').boundingBox()
  await page.keyboard.down('Shift')
  await page.mouse.move(firstBar.x + 4, firstBar.y + 5)
  await page.mouse.down()
  await page.mouse.move(firstBar.x + 40, firstBar.y + 31 * 2 + 5, { steps: 5 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  // Rows 0–2 around frames 31–41: the track drop (from 30) and the logo (from 10); the canvas drop starts at 45.
  assert.equal(await page.locator('.block:is(.picked, .current)[data-owner="A01"]').count(), 2)
  console.log('Box selection on tracks OK')

  // Scene speed: the whole scene at 2x is half as long; back to 1x restores it.
  await page.keyboard.press('Escape')
  await click('[data-do=sceneSpeed][data-v="2"]')
  assert.equal(await loc('[data-prop=duration]').inputValue(), '45')
  await click('[data-do=sceneSpeed][data-v="1"]')
  assert.equal(await loc('[data-prop=duration]').inputValue(), '90')
  console.log('Scene speed OK')

  // History: every save and outside edit is a version; restoring saves a new, labelled version.
  await click('[data-tab=history]')
  await page.waitForSelector('#list .version')
  assert((await page.locator('#list .version').count()) >= 3)
  await page.locator('#list .version').last().click()
  await page.waitForSelector('#modal .changes')
  await cmd('restoreVersion')
  await page.waitForSelector('#status:not(.dirty)')
  const restored = JSON.parse(fs.readFileSync(dir + '/project.json'))
  assert.equal(restored.scenes[1].layers.find((l) => l.id === 'B01-heading').text, 'Same policy, sim and real')
  await page.waitForFunction(() => document.querySelector('#list .version b')?.textContent.startsWith('恢复到'))
  console.log('History panel, diff and restore OK')

  // An HTML generator captured frame by frame into a transparent clip, recorded for vvs regen.
  const captured = JSON.parse(
    execFileSync(process.execPath, ['cli/vvs.js', 'capture', dir, '--page', 'generators/title.html', '--duration', '0.5', '--out', 'generated/title.webm'], { encoding: 'utf8' }),
  )
  assert.equal(captured.frames, 15)
  assert.match(captured.asset.generated.by, /^vvs capture --page generators\/title.html/)
  assert(JSON.parse(fs.readFileSync(dir + '/project.json')).library.some((a) => a.file === 'generated/title.webm'))
  console.log('HTML generator capture OK')

  // vvs render draws frames as the export does, so an agent can look at the result.
  const rendered = JSON.parse(
    execFileSync(process.execPath, ['cli/vvs.js', 'render', dir, '--scene', 'B02', '--count', '4'], { encoding: 'utf8' }),
  )
  const png = fs.readFileSync(rendered.file)
  assert.equal(png.toString('ascii', 1, 4), 'PNG')
  assert.equal(png.readUInt32BE(16), 2 * 640 + 3 * 8)
  assert.deepEqual(rendered.frames.map((f) => f.local), [0, 20, 39, 59])
  console.log('vvs render contact sheet OK')
} catch (e) {
  if (page) {
    await page.screenshot({ path: path.join(os.tmpdir(), 'vvs-smoke-error.png') })
    console.log(await page.locator('#modal').textContent())
  }
  throw e
} finally {
  await browser?.close()
  server.kill()
  fs.rmSync(dir, { recursive: true, force: true })
}
