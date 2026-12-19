import {
  Input,
  UrlSource,
  ALL_FORMATS,
  VideoSampleSink,
  Output,
  BufferTarget,
  Mp4OutputFormat,
  CanvasSource,
} from '/codec.js'
import { active, FPS, W, H, visibleScenes } from './model.js'
import { compose, sourceKey, sampleTime, getImage, mediaURL } from './render.js'

// Decode each distinct source timeline once, including grids cut from a single MP4.
export async function encode(project, selection, height, progress, signal) {
  const scenes = visibleScenes(selection)
  if (!scenes.length) throw Error('没有可导出的片段')
  if (scenes.some((s) => s.layers.some((l) => !l.hidden && l.font === 'Source Sans 3'))) {
    const fonts = await document.fonts.load('600 60px "Source Sans 3"')
    if (!fonts.length) throw Error('未加载封面字体，请刷新编辑器后重试')
  }
  if (!window.VideoEncoder || !window.VideoDecoder) throw Error('请用 Chrome 在本地地址打开，以启用视频编码')
  const canvas = document.createElement('canvas')
  canvas.width = (height * W) / H
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.scale(height / H, height / H)
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  })
  const track = new CanvasSource(canvas, {
    codec: 'avc',
    bitrate: height === 1080 ? 16000000 : 6500000,
    keyFrameInterval: 2,
  })
  output.addVideoTrack(track, { frameRate: FPS })
  const assets = new Map(project.library.map((a) => [a.file, a]))
  const inputs = new Map(),
    images = new Map()
  const total = scenes.reduce((a, s) => a + s.n, 0)
  let frame = 0
  await output.start()
  try {
    for (const s of scenes) {
      signal.throwIfAborted()
      const streams = new Map()
      for (const l of s.layers) {
        if (l.hidden) continue
        if (l.type === 'image' && !images.has(l.file)) {
          const img = getImage(l.file)
          await img.decode()
          images.set(l.file, img)
        }
        if (l.type !== 'video') continue
        const key = sourceKey(l)
        if (!inputs.has(l.file)) {
          const input = new Input({ source: new UrlSource(mediaURL(l.file)), formats: ALL_FORMATS })
          inputs.set(l.file, { input, sink: new VideoSampleSink(await input.getPrimaryVideoTrack()) })
        }
        if (!streams.has(key)) streams.set(key, { times: new Map(), sink: inputs.get(l.file).sink })
        const obj = streams.get(key)
        for (let t = l.in; t < l.out; t++) obj.times.set(t, sampleTime(l, t, assets.get(l.file)))
      }
      for (const obj of streams.values()) {
        const values = [...obj.times].sort((a, b) => a[0] - b[0]).map((pair) => pair[1])
        obj.iter = obj.sink.samplesAtTimestamps(values)
      }
      try {
        for (let t = 0; t < s.n; t++) {
          signal.throwIfAborted()
          const samples = new Map()
          try {
            for (const [key, obj] of streams) {
              if (!obj.times.has(t)) continue
              const { value } = await obj.iter.next()
              if (!value) throw Error('解码失败，片段 ' + s.id + ' 第 ' + t + ' 帧')
              samples.set(key, value)
            }
            compose(ctx, s.layers, t, (l) =>
              l.type === 'video' ? samples.get(sourceKey(l)) : images.get(l.file),
            )
            await track.add(frame / FPS, 1 / FPS)
          } finally {
            for (const sample of samples.values()) sample.close()
          }
          if (++frame % 5 === 0 || frame === total) progress(frame, total, s.id)
        }
      } finally {
        for (const obj of streams.values()) await obj.iter.return()
      }
    }
    await output.finalize()
    return new Blob([output.target.buffer], { type: 'video/mp4' })
  } finally {
    if (output.state === 'started') await output.cancel()
    for (const o of inputs.values()) o.input.dispose()
  }
}
