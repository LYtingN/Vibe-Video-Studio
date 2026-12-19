# Vibe Video Studio

**VS Code for video**：以 agent 为主、面向科研演示视频的视频编辑器。工程是一个文件夹：`project.json` 是时间线，素材只增不改，画面、动画和特效都可以写成代码。Claude Code 或 Codex 在终端里修改，你在浏览器里看结果、指出要改的地方、做精细调整，然后导出 MP4。架构说明见 [docs/spec.md](docs/spec.md)。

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
| `vvs setup [dir]` | 在工程里写入给 agent 的说明和 hook（`AGENTS.md`、`CLAUDE.md`、`.claude/settings.json`、`.codex/hooks.json`），`open` 和 `init` 会自动执行 |
| `vvs context [dir]` | 输出编辑器当前的片段、帧号、选中图层、标记 |
| `vvs marks [dir]` | 列出画面上的标记；`--remove m2` 或 `--clear` 删除 |
| `vvs render [dir]` | 渲染画面为 PNG：`--scene B02 --count 6` 出拼图，`--at 00:10:00`、`--at current`、`--mark m2` 出单帧；标记会画在图上 |
| `vvs history [dir]` / `vvs restore [dir] --to <版本>` | 版本历史；`--diff <版本>` 列出从那个版本到现在改了什么 |
| `vvs capture [dir] --page generators/x.html --duration 3 --out generated/x.mp4` | 逐帧截取 HTML 动画生成视频素材（`.webm` 保留透明背景） |
| `vvs regen [dir]` | 按记录的生成方式重新生成素材 |

## 和 agent 一起用

`vvs open` 会在工程目录里写入 `AGENTS.md`、`CLAUDE.md` 和两份 hook 配置（只管理自己的那部分，你原有的内容不会动）。之后在工程目录里打开 Claude Code 或 Codex 就行：

- **每条消息都自动附上编辑器状态**（当前片段和帧、选中的图层、画面标记），agent 不需要主动去读；
- **每次修改后自动校验**，改坏了会立刻把错误反馈给 agent；
- **每一轮修改都记进版本历史**，并用你那一轮说的话命名。

Codex 第一次在工程里启动时，需要运行 `/hooks` 信任这些 hook。

1. **"这个"**：在编辑器里选中一个图层，再在终端说"把这个往右移"。agent 运行 `vvs context` 就知道你选中了哪个图层。
2. **"这里"**：点画布上方的"标记"按钮（或按 M），在画面上点一下放一个点，拖动框出一块区域，可以顺手写一句备注。标记带编号，记录在当前帧；agent 用 `vvs marks` 读取，你可以直接说"箭头指到标记 1"。
3. **agent 自己看画面**：`vvs render` 用和导出相同的绘制代码渲染 PNG，并把你的标记画在图上，agent 改完可以自己核对位置。
4. **编辑器自动刷新**：agent 写入 `project.json` 后编辑器立即更新，⌘Z 可以撤销 agent 的修改。agent 处理完标记后会删掉，编辑器里的标记也同步消失。

5. **放心尝试**：编辑器左侧的"历史"面板列出每个版本（编辑器保存、agent 修改、恢复），点开能看到和当前相比改了什么，一键恢复。

标记只存在 `.studio/marks.json` 里，不会进入导出的视频。

## 让 AI 自由发挥：代码组件和生成器

- **代码组件**（`components/*.js`）：用 Canvas 或 WebGL 写画面和动画，作为 `code` 图层放进时间线。唯一的规则是画面由时间 t 决定。编辑器根据组件的 `params` 自动生成参数面板，组件文件一改就热更新。组件可以读取视频帧来做特效。内置了 `studio:counter`（数字滚动）、`studio:spotlight`（聚光）、`studio:adjust`（调色 / 模糊）。
- **离线生成器**（`generators/`）：HTML 动画用 `vvs capture` 逐帧截取；Blender、Python、ffmpeg 直接生成到 `media/generated/`，在素材上记录 `generated.by`，之后用 `vvs regen` 重新生成。

示例工程里都有：`components/success-curve.js` 和 C01 片段（三个内置组件），`generators/title.html`。

## 在编辑器里操作

1. 从左侧选片段。点画面里的对象、"图层"列表或时间轴上的图层条来选中图层（点时间轴不会移动播放头）。按住 Shift 或 ⌘/Ctrl 点击可以多选；在时间轴空白处拖动，或者按住 Shift 从任意位置拖动，可以框选；⌘A 选中片段里的全部图层；多选后可以整体拖动时间或位置、一起删除或复制。拖动改位置，拖角点缩放（按住 Shift 自由缩放），拖顶部圆点旋转，按住 Option 拖动可关闭吸附。
2. 双击文字，在右侧编辑内容和样式。X、Y、W、H 使用 1920 × 1080 坐标。
3. 时间码是"分:秒:帧"，每秒 30 帧。点击蓝色时间码可以精确跳转。
4. 画布上方可以添加文字、箭头、矩形、椭圆、素材。在时间轴上拖动彩条两端可以修剪，拖中间可以移动。⌘ / Ctrl + 滚轮缩放时间轴。
5. 倍速：**整段变速**在片段属性里（不选图层时显示）：输入倍速或点预设，片段长度、所有图层的时间、关键帧和淡入淡出一起缩放，视频按同样比例变速，面板上显示的是相对原片的倍速。**单个视频图层**的倍速在它的图层属性里输入倍速或点预设（0.25× – 4×），也可以在时间轴上按住 ⌥/Alt 拖动图层条右端直接拉伸。默认"保持素材范围"，倍速变了长度跟着变，关键帧一起伸缩，超出片段时片段会自动延长；也可以切换成"保持长度"。改过倍速的图层条上会显示倍速。
6. 按 S 或点"拆分"，输入时间（`00:10:00`、`10s`、`300f`、`+15f` 都可以）。选中图层时只拆这个图层，否则拆整个片段。
7. 关键帧：选中图层按 K，移到其他帧再修改，就会写入新的关键帧，中间帧线性插值。时间轴上的菱形可以左右拖动，改变关键帧所在的帧。
8. 片段属性里可以修改时长、顺序，复制、隐藏、拆分。
9. ⌘S 保存，上一版自动存进 `backups/`。导出可以选当前片段、当前章节或整个工程；尺寸可选 4K、2K、1080p、720p、480p；帧率可选 24、25、30、50、60。可以存进工程的 `exports/`，也可以通过系统的另存为对话框选任意文件夹（Chrome 会记住上次的位置）。

| 按键 | 功能 |
|---|---|
| 空格 | 播放或暂停 |
| ← / →，Shift + ← / → | 逐帧或逐秒移动 |
| T / G / V | 文字、辅助线、对照原片（需要设置 `reference`） |
| M / Esc | 进入或退出标记模式 |
| K / S | 关键帧、按时间码拆分 |
| ⌘ / Ctrl + 滚轮 | 缩放时间轴 |
| ⌘D / Delete | 复制或删除（多选时作用于全部选中的图层） |
| Shift / ⌘ 点击，⌘A | 多选图层，选中全部 |
| 时间轴空白处拖动，或 Shift + 拖动 | 框选图层 |
| 拖入素材 | 从素材库或访达拖到时间轴（放在松手的那一帧）、画布（放在松手的位置）或片段轨道（成为新片段） |
| ⌥/Alt 拖动图层条右端 | 拉伸改倍速 |
| ⌘Z / ⇧⌘Z / ⌘S | 撤销、重做、保存 |

## 界面

右上角可以切换深色和浅色主题，配色分别对应 VS Code 的 Dark Modern 和 Light Modern；默认跟随系统设置。左右两栏和时间轴的边缘都能拖动调整大小，双击边缘还原。

## 限制

只有画面，没有音轨；工程固定 1920 × 1080、30 fps 编辑，导出时可以换尺寸和帧率；需要用 Chrome 打开（导出用到 WebCodecs）。

## 开发

见 [AGENTS.md](AGENTS.md)。`npm run test:unit` 跑得很快；`npm test` 还会启动 headless Chrome 跑完整流程，包括一次导出。

## 许可

字体 Source Sans 3 使用 SIL OFL（`src/SOURCE-SANS-3-LICENSE`），图标来自 Lucide（`src/LUCIDE-LICENSE`）。
