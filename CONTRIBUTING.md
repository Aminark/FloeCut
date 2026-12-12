# Contributing to FloeCut · 参与浮剪开发

English and Chinese are both welcome. A short bug report, a clearer guide entry or a test for a tricky cut is a good first contribution. See the [roadmap](./ROADMAP.md) for ideas.

欢迎用中文提问和提交改动。[中文速览](#中文速览) · [模块分工](#where-to-work) · [路线图](./ROADMAP.md)

## Run the editor locally

Use Node.js 22.12+ and npm. From the project root, run

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Change the **California** title in the sample, undo the edit and export a short range. Run the checks in another terminal.

```sh
npm test
npm run build
```

Vitest runs once. The build checks TypeScript and writes the static site to `dist/`. Use `npm run preview` to check that build locally. No environment variables are needed to develop or test.

## Design principles

- Keep media on the device. Editing and export must work on a static host with no backend, account or watermark.
- Keep the first load small. Load expensive tools on demand. Explain the size and purpose of new dependencies, check compatibility with the [AGPL-3.0 license](./LICENSE) and update [third-party notices](./public/third-party-notices.txt).
- Keep edits reversible. Wrap a drag in `beginEdit()` and `finishEdit()` so the changes from `commit()` take one undo. Check that preview and export agree at the cut.

## Where to work

| In [src/](./src/) | Responsibility |
| --- | --- |
| `main.tsx`, `Finder.tsx`, `Dialogs.tsx` | Editor shell and shortcuts, command search, project and export dialogs · 主界面、命令搜索与弹窗 |
| [`StarPrompt.tsx`](./src/StarPrompt.tsx) | GitHub link and one-time prompt after a successful action · 仓库链接与一次性提示 |
| `model.ts`, `keyframes.ts`, `transitions.ts` | Clip types, offsets, trimming, interpolation and joins · 片段模型、裁剪、关键帧与转场 |
| `editor.ts` | Zustand state, selection, edit transactions, undo and redo · 编辑状态、选区与历史记录 |
| `storage.ts`, `backup.ts` | IndexedDB stores for edits and media, portable `.floecut` files · 本地分离存储与备份 |
| `Timeline.tsx`, `Monitor.tsx`, `Inspector.tsx` | Track interactions, preview controls and clip properties · 时间线、预览与属性面板 |
| `gizmo.ts`, `player.ts`, `effects.ts` | Canvas handles, snapping, compositing and playback · 画布变换、磁吸、合成与播放 |
| `roughAudio.ts`, `ducking.ts`, `audio.ts` | Pause and beat detection, volume keyframes and clip audio · 静音检测、卡点、自动闪避与音频处理 |
| `scriptTiming.ts`, `subtitles.ts` | Script timing and subtitle file conversion · 文稿配时与字幕文件转换 |
| `webcodecs.ts`, `export.ts`, `gif.ts` | Offline video and audio mix, MediaRecorder fallback and GIFs · 离线导出、音频混合、实时录制与动图 |
| `i18n.ts`, `fonts.ts` | Interface language and project fonts · 界面语言与项目字体 |

## Write a focused change

- Translate labels, tooltips, accessible names and errors with `t(zh, en)`, for example `t('导出', 'Export')`. Evaluate labels when rendering so **中 / EN** takes effect immediately. Leave user text as written.
- Call `announceValueMoment()` only after a successful export or backup download starts. It sends the local `floecut:value-moment` event. Opening the editor, canceling a task or encountering an error must never trigger it. See the [prompt tests](./tests/starPrompt.test.ts).
- Exercise both languages using `setLanguage('zh')` and `setLanguage('en')`. Restore the previous language and editor state after each case. See the [localized UI tests](./tests/localized-ui.test.tsx) for a React server-rendering example.
- Save stable enum IDs such as `zoom-in`. Resolve labels for display and preserve legacy values when normalizing old projects. [Enum tests](./tests/enums.test.ts) cover both languages.
- Put Vitest cases in `tests/*.test.ts` or `tests/*.test.tsx`. Build a small fixture with `makeClip` and test the result at the boundary. For example, splitting two seconds into a 2× clip with a three-second source offset should put the next clip at source second seven. See [model tests](./tests/model.test.ts). Run just that file with `npm test -- tests/model.test.ts`.
- In the PR, describe the user-visible result and how to verify it. For UI changes, include a screenshot or short recording in the sample project. For codec issues, give the browser version, OS, input codecs and export mode. Keep private footage, project backups and identifying logs out of public reports.

## Continuous integration and optional Pages deployment

[CI](./.github/workflows/ci.yml) runs tests and builds on Node.js 22 for branch pushes, pull requests and manual runs. To publish your own copy, choose **GitHub Actions** under **Settings → Pages**, then set the repository variable `ENABLE_PAGES` to `true` under **Settings → Secrets and variables → Actions → Variables**.

Set `VITE_SITE_URL` to the complete public URL including the project path. Override `VITE_REPO_URL` if the GitHub link should point elsewhere. CI defaults to the repository running the workflow. Both values are public. Push to the default branch or run CI there manually to deploy the verified `dist/` artifact. Pull requests never deploy.

## Windows desktop builds and releases

[`src-tauri/`](./src-tauri/) contains the Rust shell that runs the editor in WebView2 with Tauri v2. On Windows with stable Rust, run `npm run desktop:dev` after `npm ci` to test the app or `npm run desktop:build` to build the executable and NSIS installer.

- `scripts/generate-icons.py` regenerates the desktop icons in `src-tauri/icons/`. Run it with `npm run desktop:icons`.
- `scripts/resolve-release-version.mjs` determines the version for the Windows build and release.
- `scripts/stage-windows-release.mjs` prepares the portable app, installer and `SHA256SUMS.txt` in `release-assets/`.

The [Windows release workflow](./.github/workflows/release-windows.yml) runs tests, builds both executables and publishes them to [GitHub Releases](https://github.com/Aminark/FloeCut/releases) on pushes to `main` or `master`, on `v*` tag pushes and on manual runs (`workflow_dispatch`). Pull requests run the checks and build without publishing.

## 中文速览

欢迎用中文提问、改指南、补测试或提交代码。[路线图](./ROADMAP.md)里有适合第一次参与的小任务。

1. 准备 Node.js 22.12+ 和 npm，依次运行 `npm ci`、`npm run dev`，打开 Vite 给出的地址。用示例项目改标题、撤销，再试一次区间导出。
2. 素材留在本机，静态站点即可运行，导出无水印。保持首屏轻量，大功能按需加载。新增依赖请说明用途和体积，确认许可与 AGPL-3.0 兼容并补齐第三方声明。
3. 一次拖动用 `beginEdit()` 和 `finishEdit()` 合并为一次撤销。用 `t('导出', 'Export')` 这样的写法在渲染时生成界面文案。项目里保存稳定的枚举 ID，兼容旧值，保留用户原文。
4. 在 `tests/` 用 Vitest 覆盖正常操作和边界情况。可参考[双语界面测试](./tests/localized-ui.test.tsx)，每个用例结束后恢复语言和编辑器状态。提交前运行 `npm test` 和 `npm run build`。请写明验证步骤，界面改动附示例项目的截图或录屏。请勿上传私人素材或项目备份。
5. 本地开发和测试无需配置环境变量。要发布到 GitHub Pages，在仓库的 Pages 设置中选择 GitHub Actions，设置仓库变量 `ENABLE_PAGES=true`。可用 `VITE_SITE_URL` 指定含项目路径的完整网址，用 `VITE_REPO_URL` 覆盖当前仓库链接。只有在默认分支推送或手动运行 CI 并通过验证后才会发布。
6. Windows 桌面端的 Rust 外壳在 `src-tauri/`。安装 Rust stable 后，用 `npm run desktop:dev` 调试，`npm run desktop:build` 打包。[Windows 发布工作流](./.github/workflows/release-windows.yml)在推送到 `main` 或 `master`、推送 `v*` 标签或手动运行时自动测试、构建并发布到 GitHub Releases。拉取请求只做测试和构建。
