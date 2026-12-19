# Vibe Video Studio

以 agent 为主、面向科研演示视频的视频编辑器。工程是一个文件夹加一份 `project.json`：Claude Code 或 Codex 直接改这份文件，你在浏览器里看结果、做精细调整，然后导出 MP4。

![编辑器界面](docs/screenshot.png)

## 快速开始

需要 Node 20+ 和桌面版 Chrome。

```sh
npm install
npm start                                   # 打开示例工程 examples/minimal
node cli/vvs.js init ~/videos/my-paper      # 新建工程
node cli/vvs.js open ~/videos/my-paper      # 编辑任意工程
```

运行 `npm link` 之后，`vvs` 命令可以在任何目录使用。

| 命令 | 作用 |
|---|---|
| `vvs open [dir]` | 启动编辑器，用 Chrome 打开工程（`--port`、`--no-browser`） |
| `vvs init <dir>` | 新建空白工程 |
| `vvs validate [dir]` | 校验 `project.json`，检查素材是否齐全 |
| `vvs info [dir]` | 列出章节、片段、时长 |

## 和 agent 一起用

在工程目录里打开 Claude Code 或 Codex，告诉它工程格式在 `docs/project-format.md`，然后直接提需求，比如"在 B02 加一个跟随机器人的箭头"。改完让它运行 `vvs validate`，再刷新编辑器看效果。下一步计划加入无界面渲染和文件改动后自动刷新，见 [docs/spec.md](docs/spec.md)。

## 在编辑器里操作

1. 从左侧选片段。点画面里的对象或"图层"列表来选中图层；拖动改位置，拖角点缩放（按住 Shift 自由缩放），拖顶部圆点旋转，按住 Option 拖动可关闭吸附。
2. 双击文字，在右侧编辑内容和样式。X、Y、W、H 使用 1920 × 1080 坐标。
3. 时间码是"分:秒:帧"，每秒 30 帧。点击绿色时间码可以精确跳转。
4. 画布上方可以添加文字、箭头、矩形、椭圆、素材。在时间轴上拖动彩条两端可以修剪，拖中间可以移动。
5. 关键帧：选中图层按 K，移到其他帧再修改，就会写入新的关键帧，中间帧线性插值。
6. 片段属性里可以修改时长、顺序，复制、隐藏、拆分。
7. ⌘S 保存，上一版自动存进 `backups/`。导出可以选当前片段、当前章节或整个工程，支持 1080p 和 720p，文件写入 `exports/`。

| 按键 | 功能 |
|---|---|
| 空格 | 播放或暂停 |
| ← / →，Shift + ← / → | 逐帧或逐秒移动 |
| T / G / V | 文字、辅助线、对照原片（需要设置 `reference`） |
| K / S | 关键帧、拆分片段 |
| ⌘D / Delete | 复制或删除 |
| ⌘Z / ⇧⌘Z / ⌘S | 撤销、重做、保存 |

## 限制

只有画面，没有音轨；固定 1920 × 1080、30 fps；需要用 Chrome 打开（导出用到 WebCodecs）。

## 开发

见 [AGENTS.md](AGENTS.md)。`npm run test:unit` 跑得很快；`npm test` 还会启动 headless Chrome 跑完整流程，包括一次导出。

## 许可

字体 Source Sans 3 使用 SIL OFL（`src/SOURCE-SANS-3-LICENSE`），图标来自 Lucide（`src/LUCIDE-LICENSE`）。
