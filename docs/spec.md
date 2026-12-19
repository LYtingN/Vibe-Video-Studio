# Vibe Video Studio：架构说明

## 定位

**VS Code for video**：一个以 agent 为主的视频编辑器，专门服务科研演示视频。

- agent 在外部终端里运行（Claude Code / Codex）。编辑器不内置 agent、不调用模型、不带集成终端和命令面板。
- 人在编辑器里看画面、做简单调整，把要改的地方指给 agent。

## 原则

1. **素材是数据，其余都是代码。** 视频、图片只增不改；画面、动画、特效都用代码写。
2. **时间线是数据。** `project.json` 记录用什么、在第几帧、放在哪、参数是多少，是唯一的数据源。GUI 拖动就是改一个数字。
3. **代码定义"怎么画"，数据决定"画什么、何时、何处"。**
4. **只有一条规则：画面是时间 t 的函数。** 此外 AI 写什么代码都可以，不依赖 Remotion、HyperFrames 这类框架。
5. **机制只提供信息和安全网，不规定 agent 必须走哪条路。**
6. **保持简单。** 不用框架，不做 MCP，只有一条实时渲染路径。

## 架构

| 层 | 内容 | 运行方式 |
|---|---|---|
| 素材 | 实拍视频、图片（`media/`，只增不改） | — |
| 基本图层 | 视频、图片、文字、矩形、椭圆、箭头，供人直接交互 | 实时 |
| 代码组件 | `components/*.js` 和内置的 `studio:*`：Canvas / WebGL 的 `draw(ctx, { t, … })`，负责动画、图表、特效（可以读取视频帧） | 实时，预览和导出共用 `compose()` |
| 离线生成器 | `generators/`：HTML（`vvs capture` 逐帧截图）、Blender、Python、ffmpeg。生成的素材记录 `generated.by`，可用 `vvs regen` 重新生成 | 离线，产出新素材放回时间线 |

## AI native 的五个机制

| 机制 | 做法 |
|---|---|
| ① 指向 | 选中图层、在画面上放标记，写入 `.studio/context.json` 和 `.studio/marks.json` |
| ② 修改 | agent 直接写 `project.json` 或组件文件，编辑器通过 SSE 自动刷新、热更新 |
| ③ 校验和查看 | `vvs validate`、`vvs render`（标记会画在渲染图上） |
| ④ 保证读到 | hook：每条消息自动附上编辑器状态并给这一轮命名；每次修改后自动校验，有错就反馈给 agent。配置在 `.claude/settings.json`、`.codex/hooks.json`，由 `vvs setup` 生成 |
| ⑤ 回退 | `.studio/history.git` 只记录 `project.json`，每次变化都有一个版本，标明来源（编辑器保存 / agent 那一轮的请求 / 恢复）。编辑器里的"历史"面板和 `vvs history` / `vvs restore` 都能对比、恢复 |

## 状态

| 部分 | 状态 |
|---|---|
| 独立仓库、CLI、示例工程、测试 | ✅ |
| VS Code 风格界面、拆分、缩放、关键帧拖动、导出尺寸 / 帧率 / 位置 | ✅ |
| ①–⑤ 五个机制 | ✅ |
| 代码组件（Canvas / WebGL）、特效读取视频帧、离线生成器 | ✅ |
| 科研层：对比宫格、倍速标签、论文片头等内置组件；`vvs check`；无界面导出 | 下一步 |

## 刻意不做的

嵌入式 agent、集成终端、命令面板、MCP、操作日志 / 逐条撤销（整份快照加 git 已经够用）、HTML 实时渲染（HTML 走离线生成）、音频（暂时）。
