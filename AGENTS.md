# Vibe Video Studio：开发指南（给 agent）

面向科研演示视频、以 agent 为主的视频编辑器。产品方向见 `docs/spec.md`，工程格式见 `docs/project-format.md`。

## 结构

| 路径 | 作用 |
|---|---|
| `cli/vvs.js` | 命令行入口：`open` `init` `setup` `validate` `info` `context` `marks` `render` `history` `restore` `capture` `regen` `hook`。`setup` 写入工程里给 agent 的说明（只管理 `vvs:start` 到 `vvs:end` 之间）和 Claude Code / Codex 的 hook（按命令识别自己的条目，其余保留）；`hook prompt` 输出编辑器状态并给这一轮命名，`hook edited` 在 project.json 变化后校验、出错时以退出码 2 反馈 |
| `lib/history.js` | 在 `.studio/history.git` 里记录 project.json 的版本（只 add 这一个文件），服务端和 CLI 共用 |
| `server.js` | 本地服务，`startServer({ project, port })`：界面文件来自本仓库，`/media` `/thumbs` `/exports` `/backups` 和 `project.json` 来自工程目录。`/api/events` 用 SSE 推送 project.json 的变化；`/api/context` 写入 `.studio/context.json`；`/api/marks` 读写 `.studio/marks.json`，它的变化也会推送；`components/` 变化推送热更新；project.json 每次变化都提交到版本历史（编辑器保存带自己的标签，其余按 agent 这一轮命名）；`/api/history` 列出和读取版本 |
| `index.html`, `src/app.js` | 编辑器界面和交互状态：实时同步、共享上下文、标记、拆分对话框、面板拖动、主题 |
| `src/theme.js` | 首次绘制前设置 `data-theme`，避免主题闪烁 |
| `src/studio.css` | 所有颜色都来自 `:root[data-theme]` 里的变量，对应 VS Code 的 Dark Modern 和 Light Modern；新增样式不要写死颜色 |
| `src/headless.html` | `vvs render` 用的空白页面 |
| `src/ui.js` | 片段、图层、素材列表和属性面板的 HTML |
| `src/timeline.js` | 时间线 |
| `src/model.js` | 常量（1920×1080、30fps）、关键帧插值、`cutLayer`、`splitLayer`、`parseTime`、`validate`、`diffProjects`；没有 DOM，Node 里也能 import |
| `src/components.js`, `src/components/` | 代码组件的加载和缓存（改动后递增版本号重新 import）；内置组件 `studio:*` |
| `src/render.js` | `paint()` / `compose()` 用 Canvas 2D 画图层，`code` 图层调用组件的 `draw()`；`mediaKind()` 决定图层需要哪种解码；`Preview` 用 `<video>` 预览 |
| `src/export.js` | Mediabunny（WebCodecs）逐帧解码、合成、编码 H.264；`renderSheet()` 给 `vvs render` 出 PNG |
| `examples/minimal/` | 示例工程，素材由 ffmpeg 生成；测试都基于它 |

## 约定

- 纯 ES module，没有构建步骤，不引入框架。新依赖要有充分理由。
- 预览和导出必须共用 `compose()`，不要分叉渲染逻辑。组件只能在 `compose()` 里通过 `draw()` 运行。
- 时间是输入：任何绘制都只能由帧号（可能是小数）和数据决定。
- 界面文字用中文；代码标识符用英文。
- 改工程格式时，要同步更新 `validate()`、`docs/project-format.md` 和示例工程。
- 引擎里不能出现针对某个具体工程的逻辑（比如写死文件名、片段 id）。
- 注释只写代码本身看不出来的原因。

## 测试

```sh
npm run test:unit   # Node：模型、CLI、服务路由，约 1 秒
npm test            # 再加上 headless Chrome 冒烟测试，含一次 MP4 导出，需要本机装有 Chrome 和 ffprobe
```

改完界面或渲染后跑 `npm test`。要看画面，就用 playwright 截图再查看，不要靠猜。

## 本地运行

```sh
npm install
npm start                       # 打开 examples/minimal
node cli/vvs.js open <工程目录>
```
