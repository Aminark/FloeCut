<div align="center">

<img src="./public/floe.svg" width="64" alt="">

# FloeCut

**Free, open-source browser video editor (a lightweight, local-first CapCut alternative)**

No install, no sign-up. Your footage never leaves your device. Export watermark-free MP4 / WebM / GIF / WAV.

[![AGPL-3.0 license](https://img.shields.io/badge/License-AGPL--3.0-434d59?style=flat-square&labelColor=292f38)](./LICENSE)
![Pure browser with WebCodecs](https://img.shields.io/badge/Pure%20Browser-WebCodecs-434d59?style=flat-square&labelColor=292f38)
![Zero backend](https://img.shields.io/badge/Zero-Backend-434d59?style=flat-square&labelColor=292f38)
[![Chinese and English](https://img.shields.io/badge/中文-English-434d59?style=flat-square&labelColor=292f38)](./README.md)
![About 183 KB of gzipped entry JavaScript](https://img.shields.io/badge/JS%20gzip-~183%20KB-434d59?style=flat-square&labelColor=292f38)

[Live demo](https://aminark.github.io/FloeCut/) · [24-second sample](./docs/california.mp4) · [Quick start](#quick-start) · [Features by scenario](#features-by-scenario) · [FAQ](#faq) · [Contributing](./CONTRIBUTING.md) · [Roadmap](./ROADMAP.md) · [简体中文](./README.md)

</div>

![FloeCut previewing the California Coast project with separate title, picture and music tracks](./public/preview.jpg)

## Why FloeCut?

1. **Start editing in a tab.** Skip the multi-gigabyte install. Take 30 seconds to change the title in the built-in travel film, listen to the music and start your first export.
2. **Keep private footage private.** Canvas composites frames, Web Audio mixes sound and WebCodecs handles encoding where supported. IndexedDB stores media separately from edits. Editing and export never upload your video.
3. **Free, with no watermark, account or paid tier.** Licensed under GNU AGPL-3.0: host it on your own domain, and share source code under AGPL-3.0 if you distribute or serve modified versions.
4. **Start with a montage, then fine-tune every cut.** Record a tutorial, trim pauses, duck music under speech, cut to the beat or turn a script into captions. Resize and rotate layers on the canvas, key out a green screen, hide details with a mosaic or fill a vertical frame with a blurred background.
5. **Keep editing offline once resources load.** No backend or large FFmpeg.wasm download. WebCodecs can export in a background tab, with MediaRecorder as a real-time fallback. Take your project and media to another computer in one `.floecut` file.

## Quick start

1. Open the built-in California Coast project. Press Space to play, then pause during the opening title. Select **California** on the timeline and replace it with a place you’ve visited.
2. Drag the title in the preview until the alignment guides appear. Use `I` and `O` to set a short range and `L` to play it on a loop.
3. Select **Export** (`Ctrl+E`), choose **In to Out** or **Full timeline**, pick an available format and click **Start export**.

For your own footage, choose **New project** and drag files into the media library. For a folder of photos, try **Auto montage**. Pick a style, arrange the shots, change the title and choose **Create project**. Your original project stays intact. You can still edit every shot, transition and music clip.

[Watch a 10-second montage](./docs/montage.mp4) made with the five sample photos and the Street Beat preset. The export was converted to MP4 for playback. [See the montage controls](./docs/montage.jpg)

## Features by scenario

Press `Ctrl+K` (`⌘K` on Mac) to search for a command. Try “silence”, “beats” or “mosaic”. The keyboard icon lists shortcuts and the question mark opens the [editing guide in Chinese](./public/guide.html).

### Trim and merge everyday clips

| Goal | How to do it |
| --- | --- |
| Cut out the middle | Select the clip and press `S` at both ends of the unwanted section. Select that section and press `Shift+Delete` to close the gap. |
| Join videos | Click files in order to append them. Pick one of eight transitions between adjacent shots. Right-click a longer video to trim it or review detected scene changes before appending, inserting or overwriting. |
| Move several clips together | Drag from an empty part of a track to box-select clips. Hold `Shift` to add to the selection. Hold `Ctrl` or `Alt` and scroll to zoom at the pointer, or hold `Shift` and scroll sideways. |

### Edit talking heads, vlogs and screen tutorials

| Goal | How to do it |
| --- | --- |
| Remove pauses | In **Quick cut → Cut silence**, detect quiet sections, preview the joins and choose which pauses to remove. Only the current track closes up. |
| Lower music under speech | In **Quick cut → Auto duck**, choose the speech source and target music, analyze speech, review the curve and apply ducking keyframes. This replaces existing volume keyframes on the target music. |
| Record a tutorial | Record your screen in **Media**, then add a voice-over from the playhead in **Audio**. Add arrows, circles and hand-drawn annotations in **Shapes**. |

### Sync short videos to music and add subtitles

| Goal | How to do it |
| --- | --- |
| Change shots on the beat | In **Quick cut → Sync to beats**, detect beats or enter a BPM. Add markers, split a video track or sync photo durations to the music. |
| Time a script | In **Text → Script to captions**, paste your own script. Time lines by text length, equal intervals, speech pauses or manual taps. Pause detection estimates timing only. |
| Edit existing captions | Import SRT or WebVTT, replace words, copy styles and shift the whole track. Burn captions into the video or download a separate SRT. |
| Transcribe speech | In **Text → Transcribe**, choose a clip, the in/out range or the mix. Review the text and add a new caption track. |
| Create bilingual captions | In **Text → Translate**, check the track, target language and service URL. Review the translation before adding it on a separate track. |
| Dub the translation | In **Text → Dub**, choose the translated track, service and voice. Listen to individual lines and add an editable voice track. Mute the original audio if needed. |

Local transcription loads a roughly 22 MB runtime and 44 MB multilingual Whisper Tiny model on demand. Audio stays on your device. The model comes from Hugging Face by default. Set `VITE_WHISPER_HOST` to use a compatible mirror. Check names, spelling and timing.

Translation and dubbing are optional. Start compatible local services (the examples use ports 11434 and 8880) or enter a trusted HTTPS base URL including `/v1`. Translation uses `/chat/completions` and dubbing uses `/audio/speech` with WAV output. Allow requests from the editor origin. Clicking **Send** shares the selected captions and request settings with the service, which may charge fees. Keys stay in the dialog and are excluded from projects and backups. Long recordings speed up to fit. Review the timeline and disclose AI-generated narration when you share a video.

### Adjust color, remove a green screen or add picture-in-picture

| Goal | How to do it |
| --- | --- |
| Place an overlay or create a slow zoom | Right-click media and choose **Picture in picture**. Pause, drag a corner to resize or use the rotation handle. Hold `Shift` to rotate in 15° steps. Press `K` for a keyframe, move the playhead and adjust scale. |
| Match colors or key out a background | Right-click to copy clip attributes, select other clips and paste just the color settings. In **Crop → Chroma key**, choose the color to remove and adjust tolerance. |
| Hide private details | Use **Crop → Mosaic** to cover a fixed area. If the subject moves, split the shot, adjust each section and check every frame before sharing. |
| Turn landscape video into a vertical short | Choose 9:16 and enable **Blurred fill** under **Compositing** to fill the space above and below the shot. |

### Export files and back up a project

| File | Where to get it |
| --- | --- |
| MP4 / WebM video | **Export** offers 480p, 720p, 1080p, 1440p (2K) and 2160p (4K) at 24, 25, 30 or 60 fps. A 16:9 4K canvas renders at 3840 × 2160. Support depends on the browser and device. |
| Animated GIF / PNG cover | Set a range with `I` and `O` and export a silent looping GIF of up to 30 seconds. Larger frames or higher frame rates can shorten that limit. Use `Shift+P` to save the current frame as PNG. |
| Full-mix WAV | Choose **Export → WAV · Audio only** to mix audible video sound, narration and music from the full timeline or a range into one 48 kHz, 16-bit stereo file. For an individual clip, use its **Audio → Export WAV** control. |
| Editable project | Open the project name menu and choose **Download backup**. On another computer, choose **Restore backup** in the same menu to open a separate project. |

## FAQ

**Why do I only see WebM? Can I switch tabs while exporting?**

Available encoders depend on your browser, operating system and export settings. Choose MP4 if offered. If a format only supports silent video, save a separate WAV or choose a format with audio support. Try a short range of the sample before starting a larger project.

| Export mode | How it works | Can I switch tabs? |
| --- | --- | --- |
| WebCodecs · Fast offline | Renders MP4 or WebM frame by frame at the requested frame rate. It can finish faster than playback, depending on your device and footage. | Yes. Leave the editor open. |
| MediaRecorder · Real-time recording | Automatically takes over when offline encoding is unavailable and your browser can record the format. Captures picture and sound at playback speed. | Keep the tab visible. Hiding it stops recording. |

You can switch modes when both are available. Short projects in a desktop browser work best. Long footage, stacked layers and high resolutions use more memory. If frames drop or audio cuts out, try a lower resolution and check the file before sharing.

**Can I edit offline? Will my drafts be safe?**

You can keep editing offline after the editor and required resources load. Reloading, first-time transcription or export, and loading sample media can require network access. The ~183 KB badge refers to the gzipped JavaScript entry bundle, excluding fonts, sample media and on-demand export and speech modules.

The editor autosaves projects in IndexedDB for the current site and browser. Drafts won’t sync across browsers or sites, and clearing site data can erase them. Keep original files and download regular `.floecut` backups. Each backup includes **all imported media and fonts**, even unused files. Check the contents before sharing. The app supplies built-in assets. Undo history lasts for the current session.

**How do I change languages or use my own font?**

Use **中 / EN** in the toolbar to switch between English and Simplified Chinese. Select a text clip and choose **Text → Import local font** to load a TTF, OTF, WOFF or WOFF2 file. The font stays with the local project.

**Why is my screen recording silent?**

Open the editor over HTTPS or on localhost and grant screen or microphone access as needed. System audio depends on browser support and the sharing source. Check for a share-audio option when selecting a tab or window.

## Run locally and deploy

For development or self-hosting, use Node.js 22.12+ and npm. Run these commands in the project directory and open the local URL printed by Vite.

```sh
npm ci
npm run dev
```

Run `npm test` for tests, `npm run build` to type-check and build into `dist/`, and `npm run preview` to inspect the production build. Serve all of `dist/` on any static HTTPS host, including `assets/`, `demo/` and `guide.html`. Subdirectories work too.

Before publishing, use [`.env.example`](./.env.example) as a reference. Set your URLs in `.env.production.local` and rebuild.

```dotenv
VITE_REPO_URL=https://github.com/Aminark/FloeCut
VITE_SITE_URL=https://aminark.github.io/FloeCut/
```

- Set `VITE_REPO_URL` to your fork's repository if self-hosting. It controls the header link and the one-time Star prompt (defaults to `https://github.com/Aminark/FloeCut`).
- Set `VITE_SITE_URL` to the full public site URL including its deployment path. The build uses it for the canonical URL and absolute social preview image URL.

The [GitHub Pages workflow](./.github/workflows/ci.yml) runs verification by default. To publish, select **GitHub Actions** in Pages settings, set the two URLs as repository Actions variables and add `ENABLE_PAGES=true`. Push to the default branch or run the workflow manually on that branch. The workflow uses the current GitHub repository when `VITE_REPO_URL` is unset.

### Windows desktop app (Rust / Tauri v2)

Download the Windows x64 app from [GitHub Releases](https://github.com/Aminark/FloeCut/releases). Each release includes `SHA256SUMS.txt` so you can verify your download.

- **Portable** `FloeCut-*-windows-x64-portable.exe` is a single file. Double-click to run it without installing.
- **Installer** `FloeCut-*-windows-x64-setup.exe` offers an NSIS setup wizard in English and Chinese. No administrator rights are required.

On every push to `main` or `master`, or when you push a `v*` tag, the [GitHub Actions workflow](./.github/workflows/release-windows.yml) runs the tests, builds and packages both `.exe` files with Rust and Tauri v2, then publishes a new release on GitHub Releases.

To build from source on Windows, use Node.js 22+ (22.12+ for Vite) and stable Rust. Run `npm ci` in the project directory, then `npm run desktop:dev` to start the app in development mode or `npm run desktop:build` to build the app and NSIS installer.

## Contributing

FloeCut uses React, TypeScript, Vite and Zustand. Start with the [timeline model](./src/model.ts), [edit history](./src/editor.ts) or [preview and export pipeline](./src/player.ts). Bug reports, guide improvements and patches are welcome in English or Chinese. The sample project can help reproduce problems without sharing private footage.

If FloeCut saved you time, a **Star** on GitHub helps the next person with the same editing problem find it too.

[Contributing guide](./CONTRIBUTING.md) · [Roadmap](./ROADMAP.md) · [Design notes and launch materials](./docs/research.md) · [AGPL-3.0 license](./LICENSE) · [Third-party notices](./public/third-party-notices.txt)
