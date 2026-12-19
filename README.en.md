# Vibe Video Studio

[中文](README.md) | English

**An agent-native video editor for research demo videos. VS Code for video.**

A project is a folder. `project.json` is the timeline, media is append-only, and visuals, animation and effects can be written as code. Claude Code or Codex edits the project from the terminal. You preview in the browser, point at what should change, fine-tune by hand and export MP4.

![Editor](docs/screenshot.png)

## Features

- **Point, don't describe.** Select a layer or drop a mark on the frame. The editor state is attached to every message you send the agent.
- **The agent sees its work.** `vvs render` draws frames with exactly the same compositor as export, so the agent can check its own changes.
- **Roll back anything.** Every version of `project.json` is recorded with who changed it and in which request. Diff any two versions and restore in one click.
- **No ceiling.** Canvas and WebGL code components handle animation and effects. HTML, Blender and Python run as offline generators that produce media.
- **Direct manipulation for humans.** Timeline, keyframes, multi-select and box select, split, speed, drag-and-drop media, all in VS Code's colour themes.
- **Export.** H.264 up to 4K at 24–60 fps.

## Install

Requires Node.js 20+, git and desktop Chrome. ffmpeg is optional and only used by `vvs capture` and `vvs regen`.

```sh
git clone https://github.com/LYtingN/Vibe-Video-Studio.git
cd Vibe-Video-Studio
npm install
npm link        # puts `vvs` on PATH; without it, use `node cli/vvs.js`
npm start       # opens the example project
```

### Let an agent set it up

Paste this into Claude Code or Codex:

```text
Install and configure Vibe Video Studio (https://github.com/LYtingN/Vibe-Video-Studio) for me:
1. Check for Node.js ≥ 20, git and desktop Google Chrome; ffmpeg is optional. Tell me how to install anything missing. Do not install system software yourself.
2. Clone the repo to ~/Vibe-Video-Studio (git pull if it exists), run npm install, then npm run test:unit to confirm it works.
3. Run npm link so `vvs` is on PATH. If that lacks permission, use `node ~/Vibe-Video-Studio/cli/vvs.js` in place of `vvs`.
4. Ask me which folder holds my video project. If it contains project.json, run `vvs validate <dir>`. Otherwise run `vvs init <dir>`.
5. Tell me to run `vvs open <dir>` in a terminal (it keeps running), and that from then on I can start Claude Code or Codex in that project folder. Codex needs /hooks once to trust the project's hooks.
```

## Open your own project

```sh
vvs init ~/videos/my-paper     # create a project
vvs open ~/videos/my-paper     # open in Chrome; any folder with a project.json works
```

Drag media into the editor. Dropped on the media panel it is imported. Dropped on the timeline or canvas it is also placed. To open several projects at once, give each a different `--port`.

```text
my-paper/
├── project.json     the timeline, single source of truth
├── media/           append-only media; generated media goes in media/generated/
├── components/      Canvas code components
├── generators/      offline generators (HTML, Blender, Python)
├── exports/         exported videos
└── .studio/         editor state, marks, renders, version history (not for git)
```

## Working with an agent

Start the agent in the project folder:

```sh
cd ~/videos/my-paper && claude     # or codex
```

`vvs open` writes `AGENTS.md`, `CLAUDE.md` and hook configs (`.claude/settings.json`, `.codex/hooks.json`) into the project, touching only its own entries. The loop:

1. **Point.** Select a layer in the editor ("this"), or press M to drop a mark on the frame ("here"), optionally with a note.
2. **Ask.** Describe the change in the terminal, e.g. "point this arrow at mark 1". A hook attaches the editor state to your message.
3. **Edit.** The agent changes `project.json` or a component, and the editor reloads live. If an edit breaks the project, a hook sends the validation errors straight back to the agent.
4. **Check.** The agent renders with `vvs render` to verify, and you confirm in the editor. Undo with ⌘Z, or restore any version from the History panel.

## Extending: components and generators

Code components live in `components/` and are used as `code` layers. The inspector is generated from `params`, and edits to the file hot-reload:

```js
export const params = { to: { type: 'number', default: 95, label: 'Target' } }
export function draw(ctx, { t, fps, w, h, props, source }) {
  // draw inside the w × h box; output depends only on t (frames) and props, so any frame can be drawn
}
```

Built-ins are `studio:counter`, `studio:spotlight` and `studio:adjust`. Generators work two ways. HTML animations are recorded frame by frame with `vvs capture`. For any other tool, record the command in `generated.by` and rebuild with `vvs regen`. See [docs/project-format.md](docs/project-format.md) (Chinese) for the full format.

## CLI

| Command | Description |
|---|---|
| `vvs open [dir]` | Start the editor (`--port`, `--no-browser`) |
| `vvs init <dir>` | Create a project |
| `vvs validate [dir]` | Check the project, media and components |
| `vvs context [dir]` | Current editor state; `--brief` for a summary |
| `vvs marks [dir]` | Marks on the frame; `--remove m1`, `--clear` |
| `vvs render [dir]` | Render PNG: `--scene B02 --count 6`, `--at 00:10:00`, `--mark m1` |
| `vvs history [dir]` | List versions; `--diff <rev>` shows changes since a version |
| `vvs restore [dir] --to <rev>` | Restore a version |
| `vvs capture [dir] --page generators/x.html --duration 3 --out generated/x.mp4` | Record an HTML animation as media (`.webm` keeps transparency) |
| `vvs regen [dir]` | Rebuild media that records how it was generated |
| `vvs setup [dir]` | Rewrite the agent guide and hooks |

## Editor

| Action | How |
|---|---|
| Play, step by frame or second | Space; ← / →; Shift + ← / → |
| Select, multi-select, box select | Click; Shift or ⌘ click; drag in empty track space or Shift + drag; ⌘A |
| Split | S, then type `00:10:00`, `10s`, `300f` or `+15f` |
| Keyframes | K; drag diamonds on the timeline |
| Speed | Scene inspector: whole scene; layer inspector: one video; ⌥/Alt-drag a bar's end to stretch |
| Marks, guides, compare with reference | M; G; V |
| Zoom timeline | ⌘ / Ctrl + wheel |
| Duplicate, delete, undo, save | ⌘D; Delete; ⌘Z / ⇧⌘Z; ⌘S |

Switch between dark and light themes at the top right. Drag panel edges to resize them, and double-click an edge to reset it.

## Limitations

- Picture only for now; there is no audio track.
- Projects are edited at 1920 × 1080, 30 fps. Export can change the size and frame rate.
- Requires desktop Chrome.

## Docs and development

- [docs/spec.md](docs/spec.md): positioning, principles and architecture (Chinese)
- [docs/project-format.md](docs/project-format.md): project format and component API (Chinese)
- [AGENTS.md](AGENTS.md): code structure and conventions (Chinese)

```sh
npm run test:unit   # model, CLI, server, hooks; a few seconds
npm test            # plus headless-Chrome end-to-end tests, including export
```

## License

[MIT](LICENSE). The bundled Source Sans 3 font is under the SIL OFL (`src/SOURCE-SANS-3-LICENSE`). Icons are from Lucide (`src/LUCIDE-LICENSE`).
