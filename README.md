# Vibe Video Studio

中文 | [English](README.en.md)

**面向科研演示视频的 agent 原生视频编辑器，VS Code for video。**

工程是一个文件夹：`project.json` 是时间线，素材只增不改，画面、动画和特效可以写成代码。Claude Code 或 Codex 在终端里修改工程，你在浏览器里预览、指出要改的地方、做精细调整，最后导出 MP4。

![编辑器界面](docs/screenshot.png)

## 特性

- **指给 agent 看**：选中图层或在画面上放标记，编辑器状态会自动附在你发给 agent 的每条消息里。
- **agent 能看到结果**：`vvs render` 用和导出完全相同的绘制代码渲染画面，agent 改完可以自己核对。
- **随时回退**：`project.json` 的每个版本都有记录，注明是谁、因为哪一轮请求改的；可以对比差异，一键恢复。
- **能力不设上限**：Canvas / WebGL 代码组件负责动画和特效；HTML、Blender、Python 作为离线生成器产出素材。
- **人也能直接上手**：时间轴、关键帧、多选与框选、拆分、倍速、拖放素材，配色沿用 VS Code。
- **导出**：H.264，最高 4K，帧率 24–60 fps。

## 安装

需要 Node.js 20+、git 和桌面版 Chrome；ffmpeg 可选，`vvs capture` 和 `vvs regen` 会用到。

```sh
git clone https://github.com/LYtingN/Vibe-Video-Studio.git
cd Vibe-Video-Studio
npm install
npm link        # 让 vvs 命令全局可用；不运行的话，用 node cli/vvs.js 代替 vvs
npm start       # 打开示例工程
```

### 交给 agent 自动配置

把下面这段话发给 Claude Code 或 Codex：

```text
请帮我安装并配置 Vibe Video Studio（https://github.com/LYtingN/Vibe-Video-Studio）：
1. 检查 Node.js ≥ 20、git 和桌面版 Google Chrome 是否已安装；ffmpeg 可选。缺少的告诉我怎么装，不要擅自安装系统软件。
2. 把仓库克隆到 ~/Vibe-Video-Studio（已存在就 git pull），运行 npm install，再运行 npm run test:unit 确认安装正常。
3. 运行 npm link 让 vvs 命令全局可用；没有权限的话，之后用 node ~/Vibe-Video-Studio/cli/vvs.js 代替 vvs。
4. 问我视频工程放在哪个文件夹。里面已经有 project.json 的话，运行 vvs validate <目录> 检查；没有的话，运行 vvs init <目录> 新建。
5. 告诉我在终端运行 vvs open <目录> 打开编辑器（它会一直运行），以及之后在这个工程目录里启动 Claude Code 或 Codex 就能协作；Codex 第一次需要运行 /hooks 信任工程里的 hook。
```

## 打开你自己的工程

```sh
vvs init ~/videos/my-paper     # 新建工程
vvs open ~/videos/my-paper     # 在 Chrome 中打开；任何包含 project.json 的文件夹都可以
```

素材可以直接拖进编辑器：拖到素材面板只导入，拖到时间轴或画布会同时放好。同时打开多个工程时，用 `--port` 指定不同的端口。

```text
my-paper/
├── project.json     时间线，唯一的数据源
├── media/           素材，只增不改；生成的素材放在 media/generated/
├── components/      Canvas 代码组件
├── generators/      离线生成器（HTML、Blender、Python）
├── exports/         导出的视频
└── .studio/         编辑器状态、标记、渲染图、版本历史（不进 git）
```

## 与 agent 协作

在工程目录里启动 agent：

```sh
cd ~/videos/my-paper && claude     # 或 codex
```

`vvs open` 会在工程里写入 `AGENTS.md`、`CLAUDE.md` 和 hook 配置（`.claude/settings.json`、`.codex/hooks.json`），只修改属于它的那部分内容。之后的协作流程是：

1. **指**：在编辑器里选中图层（"这个"），或按 M 在画面上放标记（"这里"，可以附一句备注）。
2. **说**：在终端描述需求，比如"让这个箭头指到标记 1"。hook 会把编辑器状态附在消息里。
3. **改**：agent 修改 `project.json` 或组件，编辑器自动刷新；改出问题时，hook 会立即把校验错误反馈给 agent。
4. **查**：agent 用 `vvs render` 渲染画面核对，你在编辑器里确认。不满意就按 ⌘Z，或在"历史"面板里恢复到任意版本。

## 扩展：代码组件与生成器

代码组件放在 `components/` 里，作为 `code` 图层使用。编辑器会根据 `params` 自动生成参数面板，组件文件一改就热更新：

```js
export const params = { to: { type: 'number', default: 95, label: '目标值' } }
export function draw(ctx, { t, fps, w, h, props, source }) {
  // 在 w × h 的框内绘制。画面只由 t（帧）和 props 决定，所以能任意跳帧，也能逐帧导出
}
```

内置组件有 `studio:counter`、`studio:spotlight`、`studio:adjust`。离线生成器有两种用法：HTML 动画用 `vvs capture` 逐帧截取；其他工具的产物记录 `generated.by`，用 `vvs regen` 重新生成。完整格式见 [docs/project-format.md](docs/project-format.md)。

## 命令行

| 命令 | 说明 |
|---|---|
| `vvs open [dir]` | 启动编辑器（`--port`、`--no-browser`） |
| `vvs init <dir>` | 新建工程 |
| `vvs validate [dir]` | 校验工程、素材和组件 |
| `vvs context [dir]` | 编辑器当前状态；`--brief` 输出简短摘要 |
| `vvs marks [dir]` | 画面标记；`--remove m1`、`--clear` |
| `vvs render [dir]` | 渲染 PNG：`--scene B02 --count 6`、`--at 00:10:00`、`--mark m1` |
| `vvs history [dir]` | 版本列表；`--diff <版本>` 列出差异 |
| `vvs restore [dir] --to <版本>` | 恢复到指定版本 |
| `vvs capture [dir] --page generators/x.html --duration 3 --out generated/x.mp4` | 把 HTML 动画录成视频素材（`.webm` 保留透明背景） |
| `vvs regen [dir]` | 重新生成记录了生成方式的素材 |
| `vvs setup [dir]` | 重新写入 agent 说明和 hook |

## 编辑器操作

| 操作 | 方式 |
|---|---|
| 播放、逐帧、逐秒 | 空格；← / →；Shift + ← / → |
| 选择、多选、框选 | 点击；Shift 或 ⌘ 点击；在时间轴空白处拖动，或 Shift + 拖动；⌘A |
| 拆分 | S，可输入 `00:10:00`、`10s`、`300f`、`+15f` |
| 关键帧 | K；在时间轴上拖动菱形调整位置 |
| 倍速 | 片段属性：整段变速；图层属性：单个视频变速；⌥/Alt 拖动图层条右端拉伸 |
| 标记、辅助线、对照原片 | M；G；V |
| 缩放时间轴 | ⌘ / Ctrl + 滚轮 |
| 复制、删除、撤销、保存 | ⌘D；Delete；⌘Z / ⇧⌘Z；⌘S |

右上角可以切换深浅两套主题。面板边缘可以拖动调整大小，双击还原。

## 限制

- 目前只处理画面，没有音轨。
- 工程以 1920 × 1080、30 fps 编辑，导出时可以换尺寸和帧率。
- 需要使用桌面版 Chrome。

## 文档与开发

- [docs/spec.md](docs/spec.md)：定位、原则与架构
- [docs/project-format.md](docs/project-format.md)：工程格式与组件接口
- [AGENTS.md](AGENTS.md)：代码结构与开发约定

```sh
npm run test:unit   # 模型、CLI、服务端、hook，约数秒
npm test            # 另加 headless Chrome 端到端测试，含导出
```

## 许可

[MIT](LICENSE)。附带的字体 Source Sans 3 使用 SIL OFL（`src/SOURCE-SANS-3-LICENSE`），图标来自 Lucide（`src/LUCIDE-LICENSE`）。
