import { describe, expect, it } from 'vitest'
import {
  captionsInRange,
  formatSrt,
  formatTranscript,
  formatVtt,
  parseSubtitles,
} from '../src/subtitles'
import { setLanguage } from '../src/i18n'

setLanguage('zh')

describe('区间字幕导出', () => {
  it('跨越首尾的字幕裁至区间，时间以入点为零，保留区间内空隙和原项目', () => {
    const cues = [
      { start: 0, length: 1.5, text: '开头' },
      { start: 1.75, length: 0.25, text: '中间' },
      { start: 2, length: 5, text: '结尾' },
      { start: 3, length: 1, text: '出点处' },
    ]
    const result = captionsInRange(cues, { start: 1, end: 3 })
    expect(parseSubtitles(formatVtt(result))).toEqual([
      { start: 0, length: 0.5, text: '开头' },
      { start: 0.75, length: 0.25, text: '中间' },
      { start: 1, length: 1, text: '结尾' },
    ])
    expect(cues[0].length).toBe(1.5)
    expect(cues[2].length).toBe(5)
  })

  it('浮点舍入不制造入点处的额外字幕，延后首句保留开头空隙', () => {
    const cues = [
      { start: 0.1, length: 0.2, text: '入点前' },
      { start: 0.5, length: 1, text: '入点后' },
    ]
    const result = captionsInRange(cues, { start: 0.3, end: 1.2 })
    expect(formatSrt(result)).toBe('1\r\n00:00:00,200 --> 00:00:00,900\r\n入点后')
  })
})

describe('字幕导入', () => {
  it('空行缺失时按时间行恢复相邻字幕，保留数字正文和普通箭头', () => {
    const srt = [
      '7',
      '00:00:00,000 --> 00:00:01,200',
      'A --> B',
      '8',
      '00:00:01,200 --> 00:00:02,500',
      '9',
      '00:00:02,500 --> 00:00:03,000',
      '结尾',
    ].join('\r')
    expect(parseSubtitles(srt)).toEqual([
      { start: 0, length: 1.2, text: 'A --> B' },
      { start: 1.2, length: 1.3, text: '9' },
      { start: 2.5, length: 0.5, text: '结尾' },
    ])
  })

  it('WebVTT 文件头后未留空行时读出首句，同时忽略包含时间的注释', () => {
    const result = parseSubtitles(
      'WEBVTT\nintro\n00:00.000 --> 00:01.000\n第一行\n00:01.000 --> 00:02.000\n第二行\n\nNOTE\n00:02.000 --> 00:03.000\n注释',
    )
    expect(result.map((cue) => cue.text)).toEqual(['第一行', '第二行'])
  })

  it('兼容带 BOM、序号与换行的中文 SRT，保留多行正文', () => {
    const srt =
      '\uFEFF1\r\n00:00:01,250 --> 00:00:03,000\r\n<i>海边</i>\r\n第二行\r\n \r\n2\r\n00:00:03,010 --> 00:00:04,110\r\n日落'
    expect(parseSubtitles(srt)).toEqual([
      { start: 1.25, length: 1.75, text: '海边\n第二行' },
      { start: 3.01, length: 1.1, text: '日落' },
    ])
  })

  it('解析 WebVTT 的标识、两种时间格式与行内标记，忽略注释和定位设置', () => {
    const vtt = [
      'WEBVTT',
      'NOTE 示例\n00:00.000 --> 00:01.000\n这段是注释',
      'intro\n00:59.800 --> 01:00.200 align:start position:10%\n<v 旁白><c.blue>风</c><01:00.000> &amp; 海</v>',
      '01:02:03.000 --> 01:02:04.250\n1 &lt; 2<br>下一行',
    ].join('\n\n')
    expect(parseSubtitles(vtt)).toEqual([
      { start: 59.8, length: 0.4, text: '风 & 海' },
      { start: 3723, length: 1.25, text: '1 < 2\n下一行' },
    ])
  })

  it('跳过无效时间、空白正文和逆序区间，全部无效时提示用户', () => {
    const bad =
      '00:91.100 --> 02:00.000\n超出范围\n\n00:02.000 --> 00:01.000\n逆序\n\n00:02.000 --> 00:03.000\n<b></b>'
    expect(() => parseSubtitles(bad)).toThrow('未找到有效字幕')
    expect(parseSubtitles(bad + '\n\n00:03.000 --> 00:04.000\n有效')).toEqual([
      { start: 3, length: 1, text: '有效' },
    ])
  })
})

it('按时间输出纯文稿，保留原文中的换行、标点和字面量，跳过空行', () => {
  const cues = [
    { start: 5, length: 1, text: ' <A> & B ' },
    { start: 1, length: 2, text: ' 海边\n旅行。' },
    { start: 4, length: 1, text: '  ' },
  ]
  expect(formatTranscript(cues)).toBe('海边\r\n旅行。\r\n<A> & B')
  expect(cues[0].start).toBe(5)
})

describe('WebVTT 导出', () => {
  it('保留跨小时的相邻字幕和字面量，用点分隔毫秒', () => {
    const cues = [
      { start: 3599.999, length: 0.001, text: '风 & 海\n<第一幕>' },
      { start: 3600, length: 0.25, text: '山 --> 湖' },
    ]
    const body = formatVtt([...cues].reverse())
    expect(body).toBe(
      'WEBVTT\n\n00:59:59.999 --> 01:00:00.000\n风 &amp; 海\n&lt;第一幕&gt;\n\n01:00:00.000 --> 01:00:00.250\n山 --&gt; 湖\n',
    )
    expect(parseSubtitles(body)).toEqual(cues)
  })

  it('没有有效字幕时不写文件头', () => {
    expect(formatVtt([{ start: 2, length: Infinity, text: '无效' }])).toBe('')
  })
})

describe('SRT 导出', () => {
  it('相邻字幕往返保留交界时间和正文中原样显示的标签、实体', () => {
    const cues = [
      { start: 0.125, length: 0.875, text: '请键入 <b> 和 </b>' },
      { start: 1, length: 0.5, text: '字面量 &lt;、&amp; 和 <br> 符号' },
    ]
    expect(parseSubtitles(formatSrt(cues))).toEqual(cues)
  })

  it('按起点排序并重新编号，毫秒进位可跨小时，保留原数组顺序', () => {
    const later = { start: 3599.9998, length: 1.2, text: '第二段' }
    const earlier = { start: 0.125, length: 0.875, text: '第一段\n中文' }
    const cues = [later, earlier]
    const result = formatSrt(cues)
    expect(result).toBe(
      '1\r\n00:00:00,125 --> 00:00:01,000\r\n第一段\r\n中文\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,200\r\n第二段',
    )
    expect(cues[0]).toBe(later)
    expect(parseSubtitles(result)).toEqual([earlier, { ...later, start: 3600 }])
  })

  it('跳过空字幕，极短片段取整后至少保留 1 毫秒', () => {
    const result = formatSrt([
      { start: 0, length: 1, text: ' ' },
      { start: 1, length: 0.0001, text: '短' },
    ])
    expect(result).toBe('1\r\n00:00:01,000 --> 00:00:01,001\r\n短')
  })
})
