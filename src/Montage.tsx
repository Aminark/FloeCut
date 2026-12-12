import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Film, Pause, Play, Plus, Upload } from 'lucide-react'
import { current, openProject, seek, tell, useEditor } from './editor'
import { importFile } from './media'
import { looks, music, ratios, type Asset, type Ratio } from './model'
import { buildSequence, maxShots, moveShot, shotLength, themes, usableShot } from './sequence'
import { Modal, Select, Tool } from './ui'
import './montage.css'

export function Montage({ close }: { close: () => void }) {
  const project = useEditor((s) => s.project)
  const [pool, setPool] = useState(() => project.assets.filter(usableShot))
  const [shots, setShots] = useState(() => pool.slice(0, maxShots))
  const [theme, setTheme] = useState(themes[0])
  const [title, setTitle] = useState<string>()
  const [ratio, setRatio] = useState<Ratio>(project.ratio)
  const [seconds, setSeconds] = useState(theme.seconds)
  const [song, setSong] = useState(theme.soundtrack)
  const [original, setOriginal] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [listening, setListening] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const songs = [
    ...music,
    ...project.assets.filter((a) => a.kind === 'audio' && a.file && a.duration >= 2),
  ]
  const soundtrack = songs.find((a) => a.id === song)
  const total = shots.reduce((t, a) => t + shotLength(a, seconds), 0)
  const locked = !!busy
  useEffect(() => () => audio.current?.pause(), [])

  function stop() {
    audio.current?.pause()
    audio.current = null
    setListening(false)
  }
  function listen() {
    if (listening || !soundtrack) return stop()
    const el = new Audio(soundtrack.src)
    audio.current = el
    setListening(true)
    el.onended = stop
    el.play().catch(() => {
      if (audio.current !== el) return
      stop()
      setError(t('无法试听这首配乐', 'Cannot preview this track'))
    })
  }
  function toggle(a: Asset) {
    setError('')
    if (shots.includes(a)) setShots(shots.filter((it) => it !== a))
    else if (shots.length < maxShots) setShots([...shots, a])
    else
      setError(
        t(
          `最多选择 ${maxShots} 个镜头，请先取消部分勾选`,
          `Limit of ${maxShots} shots reached. Deselect a shot to add another.`,
        ),
      )
  }
  async function add(files: File[]) {
    if (!files.length || locked) return
    const added: Asset[] = []
    let failed = 0
    const size = Math.min(files.length, maxShots)
    for (const file of files.slice(0, size)) {
      setBusy(t('正在导入 ', 'Importing ') + (added.length + failed + 1) + ' / ' + size)
      try {
        const asset = await importFile(file)
        URL.revokeObjectURL(asset.src)
        if (usableShot(asset)) added.push({ ...asset, src: '' })
        else failed++
      } catch {
        failed++
      }
    }
    setPool([...pool, ...added])
    setShots([...shots, ...added].slice(0, maxShots))
    setBusy('')
    setError(
      [
        failed &&
          t(`${failed} 个文件无法读取`, `Could not read ${failed} ${failed === 1 ? 'file' : 'files'}`),
        files.length > maxShots &&
          t(`每次最多导入 ${maxShots} 个文件`, `Import up to ${maxShots} files at a time`),
        shots.length + added.length > maxShots &&
          t(
            `已选满 ${maxShots} 个镜头，其余素材可在列表中替换`,
            `${maxShots} shots selected. Swap shots from the list below.`,
          ),
      ]
        .filter(Boolean)
        .join(t('，', ' · ')),
    )
  }
  async function generate() {
    if (locked || !shots.length) return
    setBusy(t('正在生成', 'Creating…'))
    stop()
    try {
      const next = buildSequence({
        shots,
        theme,
        title: title ?? theme.name,
        ratio,
        seconds,
        soundtrack,
        original,
      })
      await openProject(next)
      const state = current()
      if (state.project.id !== next.id)
        return setError(
          t('原项目无法保存，请检查本机存储空间', 'Cannot save your project. Check local storage.'),
        )
      seek(Math.min(1, total / 2))
      close()
      tell(
        state.saveState === 'failed'
          ? t('新项目保存失败，请下载项目备份', 'Cannot save the new project. Download a backup.')
          : t(
              '短片已生成，画面、文字和配乐均可继续编辑',
              'Montage created. You can still edit the clips, text, and music.',
            ),
      )
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t('无法生成短片，请重试', 'Could not create montage. Try again.'),
      )
    } finally {
      setBusy('')
    }
  }
  return (
    <Modal
      title={t('一键成片', 'Auto montage')}
      close={() => {
        if (!locked) close()
      }}
    >
      <fieldset className="montage" disabled={locked}>
        <div className="montage-themes">
          {themes.map((item, index) => (
            <button
              key={item.name}
              aria-pressed={theme === item}
              aria-label={item.name}
              onClick={() => {
                stop()
                setTheme(item)
                setSong(item.soundtrack)
                setSeconds(item.seconds)
              }}
            >
              <img
                alt=""
                src={
                  shots.find((a) => a.id === item.cover)?.thumb ??
                  shots[index]?.thumb ??
                  shots[0]?.thumb ??
                  './demo/' + item.cover + '.webp'
                }
                style={{ filter: looks[item.look] }}
              />
              <strong
                style={{
                  fontFamily: item.title.font,
                  fontWeight: item.title.bold ? 700 : 400,
                  color: item.title.color,
                }}
              >
                {title?.trim() || item.name}
              </strong>
              <small>{item.caption}</small>
              {theme === item && <Check />}
            </button>
          ))}
        </div>
        <div className="montage-settings">
          <label>
            {t('片头标题', 'Opening title')}
            <input
              maxLength={30}
              value={title ?? theme.name}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('留空不添加标题', 'Leave blank for no title')}
            />
          </label>
          <div className="montage-config">
            <div>
              {t('画面比例', 'Aspect ratio')}
              <Select
                aria-label={t('画面比例', 'Aspect ratio')}
                value={ratio}
                onChange={(e) => setRatio(e.target.value as Ratio)}
              >
                {ratios.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </div>
            <div>
              {t('单镜时长', 'Shot duration')}
              <Select
                aria-label={t('单镜时长', 'Shot duration')}
                value={seconds}
                onChange={(e) => setSeconds(+e.target.value)}
              >
                {[1, 2, 3, 4, 5, 6].map((v) => (
                  <option key={v} value={v}>
                    {v} {t('秒', 's')}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            {t('背景音乐', 'Music')}
            <div className="montage-audio">
              <Select
                aria-label={t('背景音乐', 'Music')}
                value={song}
                onChange={(e) => {
                  stop()
                  setSong(e.target.value)
                }}
              >
                <option value="">{t('不添加配乐', 'No music')}</option>
                {songs.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
              <Tool
                title={listening ? t('暂停配乐', 'Pause music') : t('试听配乐', 'Preview music')}
                disabled={!soundtrack}
                onClick={listen}
              >
                {listening ? <Pause /> : <Play />}
              </Tool>
            </div>
          </div>
          <label className="montage-original">
            <input type="checkbox" checked={original} onChange={(e) => setOriginal(e.target.checked)} />
            {t('保留视频原声', 'Keep original audio')}
          </label>
          <p>
            {t(
              '视频从开头截取，短镜头按原时长播放。配乐自动循环至片尾。',
              'Videos start at the beginning. Short clips keep their duration. Music loops to the end.',
            )}
          </p>
        </div>
        <div className="montage-picker">
          <div className="montage-actions">
            <b>{t('镜头顺序', 'Shot order')}</b>
            <button
              onClick={() => {
                setShots(pool.slice(0, maxShots))
                setError('')
              }}
            >
              {pool.length > maxShots ? t('选前 30 个', 'First 30') : t('全选', 'Select all')}
            </button>
            <button
              onClick={() => {
                setShots([])
                setError('')
              }}
            >
              {t('清空', 'Clear')}
            </button>
            <input
              hidden
              type="file"
              accept="image/*,video/*"
              ref={input}
              multiple
              onChange={(e) => {
                add([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
            <button onClick={() => input.current?.click()}>
              <Upload />
              {t('导入素材', 'Import')}
            </button>
          </div>
          <div className="montage-list">
            {!pool.length && (
              <button className="montage-empty" onClick={() => input.current?.click()}>
                <Film />
                {t('选择照片或视频', 'Choose photos or videos')}
              </button>
            )}
            {[...shots, ...pool.filter((a) => !shots.includes(a))].map((a, index) => {
              const active = index < shots.length
              return (
                <div key={a.id}>
                  <button title={a.name} aria-pressed={active} onClick={() => toggle(a)}>
                    <span>{active ? index + 1 : <Plus />}</span>
                    <img src={a.thumb} alt="" />
                    <span>{a.name}</span>
                  </button>
                  {active && (
                    <>
                      <Tool
                        title={t('上移 ', 'Move up · ') + a.name}
                        disabled={!index}
                        onClick={() => setShots(moveShot(shots, index, -1))}
                      >
                        <ArrowUp />
                      </Tool>
                      <Tool
                        title={t('下移 ', 'Move down · ') + a.name}
                        disabled={index === shots.length - 1}
                        onClick={() => setShots(moveShot(shots, index, 1))}
                      >
                        <ArrowDown />
                      </Tool>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </fieldset>
      {error && (
        <p className="danger" role="alert">
          {error}
        </p>
      )}
      <footer className="montage-footer">
        <span>
          {t(
            `${shots.length} 个镜头 · ${+total.toFixed(2)} 秒 · 保留原项目`,
            `${shots.length} ${shots.length === 1 ? 'shot' : 'shots'} · ${+total.toFixed(2)} s · Original kept`,
          )}
        </span>
        <button className="secondary" disabled={locked} onClick={close}>
          {t('取消', 'Cancel')}
        </button>
        <button className="primary" disabled={locked || !shots.length} onClick={generate}>
          {busy || t('生成新项目', 'Create project')}
        </button>
      </footer>
    </Modal>
  )
}
