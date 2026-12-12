import { createHash } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export function validatePeBinary(filePath, minBytes = 64) {
  if (!Number.isSafeInteger(minBytes) || minBytes < 2) {
    throw new Error('minBytes must be an integer of at least 2')
  }
  const file = statSync(filePath)
  if (!file.isFile() || file.size < minBytes) {
    throw new Error(`Expected a file of at least ${minBytes} bytes: ${filePath}`)
  }
  const fd = openSync(filePath, 'r')
  try {
    const header = Buffer.alloc(2)
    if (readSync(fd, header) !== 2 || header[0] !== 0x4d || header[1] !== 0x5a) {
      throw new Error(`Missing MZ executable header: ${filePath}`)
    }
  } finally {
    closeSync(fd)
  }
  return file.size
}

export function sha256File(filePath) {
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  const fd = openSync(filePath, 'r')
  try {
    let count
    while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count))
    return hash.digest('hex')
  } finally {
    closeSync(fd)
  }
}

function executables(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.exe$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort()
}

export function findBuildArtifacts(
  targetDir,
  fallbackDirs = ['src-tauri/target/x86_64-pc-windows-msvc/release', 'src-tauri/target/release'],
  appVersion,
) {
  const directories = new Set([targetDir, ...fallbackDirs].map((dir) => resolve(dir)))
  // Keep both executables from one build, even if another target has a partial build.
  for (const dir of directories) {
    const portable = executables(dir).find((name) => name.toLowerCase() === 'floecut.exe')
    if (!portable) continue
    const nsis = join(dir, 'bundle', 'nsis')
    const installers = executables(nsis)
    const setups = installers.filter((name) => /-setup\.exe$/i.test(name))
    // Tauri leaves older <product>_<version>_x64-setup.exe files in reused targets.
    const setup =
      setups.find((name) => appVersion && name.toLowerCase().endsWith(`_${appVersion}_x64-setup.exe`)) ??
      setups[0] ??
      installers[0]
    if (setup) return { portablePath: join(dir, portable), setupPath: join(nsis, setup) }
  }
  throw new Error(
    `Could not find floecut.exe and bundle/nsis/*-setup.exe in ${[...directories].join(', ')}`,
  )
}

function checksumLines(checksums) {
  return Object.keys(checksums)
    .sort()
    .map((name) => `${checksums[name]}  ${name}\n`)
    .join('')
}

export function formatReleaseNotes({
  releaseTag,
  appVersion,
  portableName,
  setupName,
  checksums,
  sha,
  runNumber,
  repo,
}) {
  const download = (name) =>
    repo
      ? `[\`${name}\`](https://github.com/${repo}/releases/download/${encodeURIComponent(releaseTag)}/${name})`
      : `\`${name}\``

  return `## FloeCut · Windows x64

### 下载 / Downloads

任选一个文件即可。Choose one file.

| 文件 / File | 使用方式 / How to use |
| --- | --- |
| ${download(portableName)} | **Portable \`.exe\`（绿色便携版，双击即用免安装）**<br>Double-click to run without installing. |
| ${download(setupName)} | **Setup \`.exe\`（Windows 安装包，自动创建快捷方式与卸载入口）**<br>Run the installer to create shortcuts and an uninstall entry. |

### 系统要求 / Requirements

**Windows 10/11 x64** · Microsoft Edge WebView2 Runtime

Windows 11 和较新的 Windows 10 通常已预装 WebView2。安装包内含 WebView2 引导程序，可在需要时联网下载安装运行时。

Windows 11 and recent versions of Windows 10 normally include WebView2. The installer includes the WebView2 bootstrapper to download the runtime if needed.

### SHA-256 校验 / Verify your download

在下载目录中打开 PowerShell，运行以下命令，将结果与下方对应文件的哈希值或 \`SHA256SUMS.txt\` 比对。

Open PowerShell in the download folder and compare the hash for your file with the matching entry below or in \`SHA256SUMS.txt\`.

\`\`\`powershell
Get-FileHash -Algorithm SHA256 -Path '.\\FloeCut-*-windows-x64-*.exe' | Format-List Path, Hash
\`\`\`

\`\`\`text
${checksumLines(checksums)}\`\`\`

### 构建信息 / Build details

- 版本 / Version \`${appVersion}\`
- 标签 / Tag \`${releaseTag}\`
- 提交 / Commit \`${sha || '—'}\`
- 构建编号 / Run \`${runNumber || '—'}\`
`
}

function prepareOutput(outDir) {
  mkdirSync(outDir, { recursive: true })
  // The workflow uploads *.exe. Remove old release assets, but never erase arbitrary user files.
  const files = readdirSync(outDir)
  const asset = /^FloeCut-.+-windows-x64-(portable|setup)\.exe$/i
  if (files.some((name) => /\.exe$/i.test(name) && !asset.test(name))) {
    throw new Error(`Output directory contains unrelated executables: ${outDir}`)
  }
  for (const name of files) {
    if (asset.test(name) || name === 'SHA256SUMS.txt' || name === 'RELEASE_NOTES.md') {
      unlinkSync(join(outDir, name))
    }
  }
}

export function stageWindowsRelease({
  releaseTag,
  appVersion,
  targetDir,
  fallbackDirs,
  outDir,
  minBytes = 64,
  repo,
  sha,
  runNumber,
}) {
  if (!releaseTag || !appVersion || !targetDir || !outDir) {
    throw new Error('Required arguments are --tag, --version, --target-dir and --out-dir')
  }
  const safeTag = releaseTag.replace(/[^a-z0-9._-]+/gi, '-')
  const prefix = `FloeCut-${safeTag}-windows-x64`
  const portableName = `${prefix}-portable.exe`
  const setupName = `${prefix}-setup.exe`
  const { portablePath, setupPath } = findBuildArtifacts(targetDir, fallbackDirs, appVersion)
  validatePeBinary(portablePath, minBytes)
  validatePeBinary(setupPath, minBytes)

  prepareOutput(outDir)
  const checksums = {}
  for (const [source, name] of [
    [portablePath, portableName],
    [setupPath, setupName],
  ]) {
    const destination = join(outDir, name)
    copyFileSync(source, destination)
    checksums[name] = sha256File(destination)
  }

  const manifest = { releaseTag, appVersion, portableName, setupName, checksums, outDir }
  writeFileSync(join(outDir, 'SHA256SUMS.txt'), checksumLines(checksums))
  writeFileSync(
    join(outDir, 'RELEASE_NOTES.md'),
    formatReleaseNotes({ ...manifest, sha, runNumber, repo }),
  )
  return manifest
}

function main() {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      version: { type: 'string' },
      'target-dir': { type: 'string' },
      'out-dir': { type: 'string' },
      repo: { type: 'string', default: process.env.GITHUB_REPOSITORY },
      sha: { type: 'string', default: process.env.GITHUB_SHA },
      'run-number': { type: 'string', default: process.env.GITHUB_RUN_NUMBER },
      'min-bytes': { type: 'string', default: process.env.CI ? '1048576' : '64' },
    },
  })
  const manifest = stageWindowsRelease({
    releaseTag: values.tag,
    appVersion: values.version,
    targetDir: values['target-dir'],
    outDir: values['out-dir'],
    repo: values.repo,
    sha: values.sha,
    runNumber: values['run-number'],
    minBytes: Number(values['min-bytes']),
  })
  console.log(JSON.stringify(manifest, null, 2))
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) main()
