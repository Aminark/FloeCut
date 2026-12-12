import { t } from './i18n'
import { Copy, FileDown, FileUp } from 'lucide-react'
import { copyProject, createBackup, readBackup } from './backup'
import { current, openProject, tell, update, useEditor } from './editor'
import type { Project } from './model'
import { announceValueMoment } from './StarPrompt'

async function openCopy(file?: File) {
  const { project, busy, exporting } = current()
  if (busy || exporting) return tell(t('请等待当前任务完成', 'Wait for the current task to finish'))
  update({ busy: true, playing: false })
  try {
    if (file) tell(t('正在读取项目和素材…', 'Loading project and media…'))
    const next = file ? await readBackup(file) : copyProject(project)
    if (current().project.id !== project.id)
      return tell(t('已切换项目，请重新打开备份', 'Project changed. Open the backup again.'))
    await openProject(next)
    if (current().project.id !== next.id) return
    if (current().saveState === 'failed')
      tell(
        t(
          '已打开项目，本机存储空间不足，请保留原文件',
          'Project opened, but local storage is full. Keep the original file.',
        ),
      )
    else
      tell(
        file
          ? t('已恢复为独立项目', 'Backup restored as a separate project')
          : t('已打开项目副本', 'Project copy opened'),
      )
  } catch (error) {
    tell(
      error instanceof Error ? error.message : t('无法打开项目文件', 'Could not open the project file'),
    )
  } finally {
    update({ busy: false })
  }
}

function chooseBackup() {
  // Keep the native input alive independently of the project menu.
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.floecut'
  input.hidden = true
  input.onchange = () => {
    const file = input.files?.[0]
    input.remove()
    if (file) void openCopy(file)
  }
  input.oncancel = () => input.remove()
  document.body.append(input)
  input.click()
}

function download(project: Project) {
  try {
    const link = document.createElement('a')
    link.download = project.name.replace(/[<>:"/\\|?*]/g, '-') + '.floecut'
    link.href = URL.createObjectURL(createBackup(project))
    link.click()
    announceValueMoment()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  } catch (error) {
    tell(error instanceof Error ? error.message : t('项目备份失败，请重试', 'Backup failed. Try again.'))
  }
}

export function ProjectFiles({ close }: { close: () => void }) {
  const disabled = useEditor((s) => s.busy || s.exporting)
  return (
    <>
      <button
        disabled={disabled}
        onClick={() => {
          close()
          void openCopy()
        }}
      >
        <Copy />
        {t('创建项目副本', 'Duplicate project')}
      </button>
      <button
        disabled={disabled}
        title={t(
          '下载含已导入素材的 .floecut 项目文件',
          'Download a .floecut file with all imported media',
        )}
        onClick={() => {
          download(current().project)
          close()
        }}
      >
        <FileDown />
        {t('下载项目备份', 'Download backup')}
      </button>
      <button
        disabled={disabled}
        title={t('以新项目打开 .floecut 文件', 'Open a .floecut file as a new project')}
        onClick={() => {
          chooseBackup()
          close()
        }}
      >
        <FileUp />
        {t('从备份恢复', 'Restore backup')}
      </button>
    </>
  )
}
