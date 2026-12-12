# 浮剪 FloeCut 的设计与推广参考

浮剪面向想直接在浏览器里剪完一条短片的人。第一次打开，用户可以先在示例项目里改标题、换音乐、试导出，再决定是否导入自己的素材。

## 从三个项目看剪辑体验

以下项目用于研究公开的功能、交互和介绍方式。浮剪的界面独立设计，剪辑逻辑与导出代码独立编写。

| 项目 | 值得借鉴的交互 | 项目介绍的写法 |
| --- | --- | --- |
| [OpenCut](https://github.com/OpenCut-app/OpenCut) | [时间线预览](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/core/managers/timeline-manager.ts#L702-L768)将拖动中的改动暂存，松手后一次提交。用户撤销一次就能回到拖动前。 | 主仓区分当前可用版本和重写计划。[经典版](https://github.com/OpenCut-app/opencut-classic#why)用隐私、费用和易用性解释用户为什么值得一试。 |
| [FreeCut](https://github.com/walterlow/freecut) | [吸附逻辑](https://github.com/walterlow/freecut/blob/5ceeeb388eef5423640b7db157706274bf1b8165/src/features/timeline/hooks/use-snap-calculator.ts)按缩放比例换算吸附距离，排除正在拖动的片段。放大时间线后仍可精调切点。 | 首页先放体验链接和完整工作区截图，再用局部截图展示时间线、导出等具体操作。 |
| [OpenVideo Editor](https://github.com/openvideodev/react-video-editor) | [播放头](https://github.com/openvideodev/react-video-editor/blob/9a8c5296da4b258f66dfb7ad73de96be62478bca/src/components/editor/timeline/playhead.tsx)在拖动时立即跟随指针，同时通知播放器定位，减少等待画面更新时的迟滞感。 | 一句话说明用途和适用人群，紧接预览图与功能列表，技术栈和安装说明放在后面。 |

OpenCut 主仓已将原有网页版归档至 OpenCut Classic。上表中的时间线源码取自该归档版本。

## 从素材到成片，第二轮功能对照

| 使用场景 | 公开项目中的做法 | 浮剪的实现 |
| --- | --- | --- |
| 口播里有长停顿 | [Clipcillo](https://github.com/Fierillo/clipcillo#readme) 让用户在删除前审阅静音区间 | 在浏览器内分析音频，保留句子边缘的声音，试听接缝后按勾选结果合拢同轨片段。见 [roughAudio.ts](../src/roughAudio.ts) |
| 旅行照片跟着音乐换镜头 | [Edituno](https://github.com/Donacgreece/Edituno#readme) 提供节拍标记和切分密度 | 可以从音乐重音打点，也可以按指定 BPM 排列。照片轨支持保留首尾时间并调整中间的镜头长度 |
| 长素材只选几个镜头 | [FreeCut 的素材预剪快捷键](https://github.com/walterlow/freecut/blob/5ceeeb388eef5423640b7db157706274bf1b8165/src/features/timeline/hooks/shortcuts/use-source-monitor-shortcuts.ts) 将源入出点和目标轨编辑分开，项目也提供[镜头检测](https://github.com/walterlow/freecut#readme) | [sourceEdits.ts](../src/sourceEdits.ts) 用低分辨率采样比较色彩与空间变化，细化切点后交给用户核对。插入或覆盖只改目标轨，保留原素材 |
| 只导出几秒循环动图 | [Reframe 的导出设置](https://github.com/reframe-oss/reframe/blob/375a9f31ae106c6c8cf31de478310306098fab4e/src/lib/exportProfiles.ts) 区分普通视频与 GIF 的设置 | 动图按项目帧时间合成，不包含音频。用 [gifenc](https://github.com/mattdesl/gifenc) 编码，并根据尺寸和帧数估算开销。见 [gif.ts](../src/gif.ts) |

以上对照用于确定交互目标。浮剪的时间线、音频分析、场景检测与素材预剪均为独立实现。

## 浮剪的实现取舍

浮剪使用 React、TypeScript 和 Vite。[片段模型](../src/model.ts)分别记录时间线位置和原素材的播放起点。例如，片段从素材第 3 秒开始，以 2 倍速播放，在片段第 2 秒切开，右半段应从素材第 7 秒继续。这个例子可以用来检验[变速后分割](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/commands/timeline/element/split-elements.ts#L75-L155)是否连续。

多个项目保存在当前浏览器的 IndexedDB 中。介绍本地保存时也应说明边界，换浏览器不会自动同步项目，清除站点数据可能导致项目丢失。

[FreeCut 的导出模块](https://github.com/walterlow/freecut/blob/5ceeeb388eef5423640b7db157706274bf1b8165/src/runtime/renderer/client-renderer.ts#L230-L253)在编码前检查浏览器能力。浮剪按格式、分辨率和帧率[检测编码器](../src/webcodecs.ts)，优先用 WebCodecs 逐帧导出 MP4 或 WebM，允许切换标签页。如果浏览器只支持[实时录制](../src/export.ts)，MediaRecorder 需要页面保持可见。宣传时应把两种模式讲清楚，避免承诺固定导出速度或所有设备都有 MP4。整片 WAV 混音和无声 GIF 也能单独导出。

## 让第一次搜索的人找到答案

README 开头建议放一张真实工作区截图，配上“打开示例，改掉片头文字，导出一条短片”的体验路径。部署后再加公开体验链接。开发环境、构建步骤和兼容性说明各自成节，方便贡献者定位。

[使用指南](../public/guide.html)可以直接用用户会问的问题做小标题。Google 的[搜索摘要说明](https://developers.google.com/search/docs/appearance/snippet?hl=zh-cn)指出，摘要主要取自可见正文。每个问题下写出操作步骤和结果，比堆叠搜索词更有帮助。

| 搜索意图举例 | 正文应直接回答的问题 |
| --- | --- |
| 在线剪掉视频中间一段、合并两个视频 | 在哪里分割，如何删除多余片段并把前后两段接起来？ |
| 给视频加字幕、视频配背景音乐 | 如何控制文字出现的时间，怎样调小音乐音量？ |
| 录屏讲解时音乐盖住人声 | 在哪里选择人声来源和目标音乐，怎样预览自动闪避的音量曲线？ |
| 横屏视频改竖屏 | 如何改成 9:16，主体被裁掉时怎样调整画面？ |
| 免费无水印视频剪辑、不上传视频的剪辑器 | 文件留在哪里，导出时为什么可能只有 WebM？ |

## GitHub About

**中文**

> 浮剪 FloeCut 是免费开源的浏览器多轨视频剪辑器，适合想找轻量剪映 / CapCut 平替的人。免安装、免登录，素材留在本机。剪掉口播停顿、配字幕、让音乐自动避开人声，无水印导出 MP4、WebM、GIF 或 WAV。

**English**

> FloeCut is a free, open-source browser video editor and a lightweight, local-first CapCut alternative. Trim pauses, add captions and duck music under speech on a multitrack timeline. No sign-up or uploads. Export watermark-free MP4, WebM, GIF or WAV.

## [GitHub Topics](https://docs.github.com/zh/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics)

`video-editor` `capcut-alternative` `browser-video-editor` `online-video-editor` `open-source-video-editor` `webcodecs` `local-first` `no-watermark` `multi-track` `timeline` `captions` `subtitles` `screen-recorder` `audio-ducking` `gif-maker` `keyframes` `react` `typescript` `vite` `privacy-first`

## 发布文案

发布前，用实际体验地址替换 `https://aminark.github.io/FloeCut`，用 GitHub 仓库主页替换 `https://github.com/Aminark/FloeCut`，两处网址末尾均不加斜杠。体验地址也可填入 GitHub About 的 Website。还没部署时，删去体验和指南链接，附上仓库里的 [24 秒样片](./california.mp4)。

### GitHub Release

```md
## 浮剪 FloeCut · 在预览里排画面，让配乐跟着人声走

做一条带旁白的教程时，先拖动画中画的四角调大小，沿辅助线对齐，再打开「快剪 → 自动闪避」。选好旁白和配乐，预览音量曲线，一次写入可编辑的关键帧。

- 时间线支持围绕鼠标指针缩放，也能从空白处拖框多选。
- 浏览器支持时，WebCodecs 可在后台导出 MP4 或 WebM。实时录制时请保持标签页可见。
- 只想听声音？在导出窗口选 WAV，就能保存整片混音。

[打开示例项目](https://aminark.github.io/FloeCut/) · [阅读使用指南](https://aminark.github.io/FloeCut/guide.html) · [反馈问题](https://github.com/Aminark/FloeCut/issues)
```

### V2EX

```text
做了个不用上传素材的在线视频剪辑器，能剪口播停顿、让配乐自动变小

剪一小段录屏，最费时间的往往是逐句找停顿、调音乐。浮剪 FloeCut 把这两步放在「快剪」里。静音区间可以先试听再删，配乐压低多少、停多久再回升也能自己调。

第一次打开就有一条 24 秒的海岸短片。改掉 California 这行字，拖到画面中央，就能试试无水印导出。无需登录，素材在浏览器里处理，换电脑前记得下载带素材的 .floecut 备份。

体验 https://aminark.github.io/FloeCut
源码 https://github.com/Aminark/FloeCut（AGPL-3.0）

如果你剪过口播，想听听哪些地方还需要反复手调。
```

### Hacker News

```text
Show HN: FloeCut – A local-first video editor that runs in your browser
https://aminark.github.io/FloeCut

I built FloeCut for small edits like cutting a pause out of a screencast. You can try it without uploading anything. The first project is an editable 24-second clip.

Canvas composites the frames and Web Audio mixes the tracks. When the browser supports the requested codecs, WebCodecs encodes frames independently of playback. The MediaRecorder fallback runs in real time and needs a visible tab.

The app is a static site. Projects live in IndexedDB, and a .floecut backup packs the edits and imported media into one file. Source (AGPL-3.0) at https://github.com/Aminark/FloeCut.

I'd love to hear which export modes are available on your browser and OS, especially for projects with audio.
```

### Reddit

```text
I built a free browser editor for narrated clips. How well does the music ducking work for you?

In FloeCut, put a voice-over and a music clip on separate tracks. Open Quick cut → Auto duck, choose the two clips, then preview the volume curve. If the music jumps back up between words, try increasing Hold. Apply the keyframes when the curve looks right.

You can also record your screen, add captions from a script, and save the full mix as a WAV. No account or uploads, and video exports have no watermark.

Try it at https://aminark.github.io/FloeCut or read the source at https://github.com/Aminark/FloeCut. If you have a noisy recording, do the default settings catch quiet words or lower the music too often? A description is enough. Please keep private footage on your device.
```
