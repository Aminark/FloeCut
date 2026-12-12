# FloeCut roadmap · 浮剪路线图

The aim is to finish a short video in one browser tab, with your media on your device. Pick a task below or suggest an editing problem we missed.

浮剪希望让你在一个浏览器标签页里剪完一条短片，素材留在本机。可以从下方挑一件小事试试，也欢迎用中文或英文提出实际剪片时遇到的难题。

## Shipped · 已实现

| Workflow · 场景 | What you can do · 已有功能 |
| --- | --- |
| Edit · 剪辑 | Arrange clips on a multi-track timeline, zoom with Ctrl/⌘ + wheel and drag a selection box across tracks. Animate with keyframes and join shots with 8 transitions. / 多轨剪辑、Ctrl/⌘ + 滚轮缩放、跨轨框选、关键帧动画和 8 种转场。 |
| Compose · 画面 | Select, scale, rotate and snap layers on the canvas. Apply chroma key, masks, mosaic and graphic overlays. / 在画布上缩放、旋转和吸附对齐，添加抠像、蒙版、马赛克和图形标注。 |
| Record · 录制 | Record a screen and add voice-over at the playhead. / 录制屏幕，在播放头位置录旁白。 |
| Time the cut · 节奏 | Remove silence, sync cuts to beats and duck music under speech with volume keyframes. / 剪掉静音、音乐卡点，用音量关键帧自动压低配乐。 |
| Caption · 字幕 | Transcribe with Whisper Tiny on device, time a script, import SRT or WebVTT and export SRT. / Whisper Tiny 本机听写、文稿配字幕、导入 SRT 或 VTT、导出 SRT。 |
| Translate and dub · 译制 | Send captions to a configured translation or speech service and add editable tracks. / 按需接入翻译与语音服务，译文和配音可独立编辑。 |
| Resolution · 分辨率 | Export up to 2160p on compatible devices. / 设备支持时可选 1440p、2160p 导出。 |
| Export · 导出 | Render MP4 or WebM offline with WebCodecs where supported, with a real-time MediaRecorder fallback. Save a WAV mix or looping GIF. / 支持时用 WebCodecs 逐帧导出，否则回退到实时录制。可另存混音 WAV 或循环 GIF。 |
| Keep a project · 保存 | Store media separately from edits in IndexedDB and move projects with `.floecut` backups. / 素材和剪辑记录分开存储，用 `.floecut` 备份把项目带到另一台设备。 |

## Up next · Help wanted · 欢迎参与

These are proposals. Scope and order are open for discussion. 以下是待讨论的方向，还没有排定发布日期。

### Small · `good first issue` · 适合初次参与

- **Try the sample.** Compare the same five-second export in two browsers. Record the browser versions, available formats and any difference in sync. / 用两款浏览器导出示例中相同的五秒，记录浏览器版本、可选格式和音画同步情况。
- **Improve a hint.** Show how to align a title to a third of the frame and hold Alt to move it freely. Check both languages in the [preview](./src/Monitor.tsx). / 为预览画布补一条双语操作提示，说明标题如何吸附到三分线，以及如何按住 Alt 自由移动。
- **Cover a boundary.** Extend the [subtitle tests](./tests/subtitles.test.ts) with two adjacent cues, one ending exactly when the next starts. Check that SRT export and reimport preserve both timestamps. / 为首尾相接的两条字幕补测试，确认导出 SRT 再导入后，两条字幕的时间点都没有变化。

### Medium · 中型改进

- **Webcam picture-in-picture.** Record a camera alongside a screen capture. Put the camera on its own track so the presenter can move or trim it. / 同步录屏和摄像头，摄像头画面可单独调整位置和时长。
- **Automation, first step.** Define a versioned JSON edit list for a trim, a title and an export range. Validate it against a small sample project before adding CLI and MCP controls. / 先用 JSON 描述裁剪、标题和导出区间，再逐步接入命令行和 MCP。

### Large · 较大项目

- **Accelerate local transcription.** Compare WebGPU and WASM transcription on long recordings and measure peak memory. / 对比 WebGPU 和 WASM 的长音频听写速度和峰值内存。
- **WebGL effects.** Start with green spill suppression around hair and clothing. Compare preview and exported frames before moving more real-time effects to shaders. / 先用着色器去除绿幕边缘溢色，核对预览与成片，再扩展实时特效。
- **Keyframe curves and dope sheet.** Edit easing per property and move groups of keys without shifting unrelated animation. / 分属性编辑曲线，在关键帧时间表里成组移动时间点。
- **Large files.** Offer Origin Private File System (OPFS) storage for large media. Test quota limits, interrupted imports and `.floecut` restores alongside IndexedDB. / 大文件可选用 OPFS 存储，验证空间不足、导入中断和备份恢复。

Tell us which task you want to try and how you would test it. [Contributing · 参与开发](./CONTRIBUTING.md) · [中文介绍](./README.md) · [English overview](./README.en.md)
