import { describe, expect, it, onTestFinished } from 'vitest'
// @ts-ignore The browser project's tsconfig does not include Node declarations.
import { createRequire } from 'node:module'
// @ts-expect-error The release scripts are standalone JavaScript without type declarations.
import * as version from '../scripts/resolve-release-version.mjs'
// @ts-expect-error The release scripts are standalone JavaScript without type declarations.
import * as staging from '../scripts/stage-windows-release.mjs'

const require = createRequire(import.meta.url)
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { fileURLToPath } = require('node:url')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const process = require('node:process')
const root = fileURLToPath(new URL('../', import.meta.url))

function temporaryDirectory() {
  const dir = fs.mkdtempSync(join(tmpdir(), 'floecut-release-'))
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function runScript(cwd: string, script: string, args: string[], env: Record<string, string>) {
  const output = execFileSync(process.execPath, [join(root, 'scripts', script), ...args], {
    cwd,
    env: { ...process.env, GITHUB_OUTPUT: '', ...env },
    encoding: 'utf8',
    stdio: 'pipe',
  })
  return JSON.parse(output)
}

describe('release metadata', () => {
  const push = {
    packageVersion: '0.3.0',
    eventName: 'push',
    ref: 'refs/heads/main',
    refName: 'main',
    runNumber: '12',
    sha: 'a1b2c3d456789',
  }
  const stable = {
    appVersion: '0.3.0',
    releaseTag: 'v0.3.0',
    shouldPublish: true,
    isPrerelease: false,
    makeLatest: true,
  }

  it.each(['0.3.0', 'v0.3.0-beta.1', ' 0.3.0+build.75 ', 'v0.3.0-rc.1+git.abc'])(
    'extracts the numeric Windows version from %s',
    (value) => expect(version.normalizeBaseVersion(value)).toBe('0.3.0'),
  )

  it.each(['', 'nightly', 'x0.1.2', '0.3', '01.2.3', '1.2.03', '1.2.3.4', '1.2.3-', '1.2.3rc'])(
    'rejects invalid versions like "%s"',
    (value) => expect(() => version.normalizeBaseVersion(value)).toThrow(/version/i),
  )

  it('uses the bare version on the first main push', () => {
    expect(version.resolveReleaseMetadata({ ...push, existingTags: ['v0.2.0'] })).toEqual(stable)
  })

  it('keeps subsequent master builds stable and latest, with a numeric app version', () => {
    expect(
      version.resolveReleaseMetadata({
        ...push,
        ref: 'refs/heads/master',
        refName: 'master',
        existingTags: new Set(['v0.3.0']),
      }),
    ).toEqual({ ...stable, releaseTag: 'v0.3.0-build.12' })
  })

  it('disambiguates repeated runs by short SHA, even if that tag was also published', () => {
    const existingTags = ['v0.3.0', 'v0.3.0-build.12']
    const tag = 'v0.3.0-build.12.a1b2c3d'
    expect(version.resolveReleaseMetadata({ ...push, existingTags })).toEqual({
      ...stable,
      releaseTag: tag,
    })
    existingTags.push(tag)
    expect(version.resolveReleaseMetadata({ ...push, existingTags }).releaseTag).toBe(`${tag}.1`)
    expect(version.resolveReleaseMetadata({ ...push, existingTags, sha: '' }).releaseTag).toBe(
      'v0.3.0-build.12.1',
    )
  })

  it.each([
    ['v0.4.0', false],
    ['v0.4.0-rc.1', true],
  ] as const)('preserves an explicit tag push of %s', (releaseTag, isPrerelease) => {
    const input = {
      ...push,
      ref: `refs/tags/${releaseTag}`,
      refName: releaseTag,
      existingTags: [releaseTag],
    }
    expect(version.resolveReleaseMetadata(input)).toEqual({
      ...stable,
      releaseTag,
      appVersion: '0.4.0',
      isPrerelease,
      makeLatest: !isPrerelease,
    })
  })

  it('can use a tag name alone and respects an explicit branch of the same name', () => {
    const input = { ...push, refName: 'v1.2.3' }
    expect(version.resolveReleaseMetadata({ ...input, ref: undefined }).appVersion).toBe('1.2.3')
    expect(version.resolveReleaseMetadata({ ...input, ref: 'refs/heads/v1.2.3' })).toEqual(stable)
  })

  it('derives the numeric version directly from a tag ref when the short name is absent', () => {
    expect(version.resolveReleaseMetadata({ eventName: 'push', ref: 'refs/tags/v2.0.1' })).toEqual({
      ...stable,
      releaseTag: 'v2.0.1',
      appVersion: '2.0.1',
    })
  })

  it('creates an unpublished PR build even on a prerelease package version', () => {
    const input = { ...push, eventName: 'pull_request', packageVersion: '0.3.0-beta.1' }
    expect(version.resolveReleaseMetadata(input)).toEqual({
      releaseTag: 'v0.3.0-pr.12',
      appVersion: '0.3.0',
      isPrerelease: true,
      shouldPublish: false,
      makeLatest: false,
    })
    expect(version.resolveReleaseMetadata({ ...input, runNumber: '' }).releaseTag).toBe('v0.3.0-pr.1')
  })

  it.each([
    [' 0.4.0 ', 'false', 'v0.4.0', '0.4.0', false],
    ['v0.4.0-rc.1', 'TRUE', 'v0.4.0-rc.1', '0.4.0', true],
    ['nightly', true, 'vnightly', '0.3.0', true],
    ['  ', false, 'v0.3.0-build.12', '0.3.0', false],
  ] as const)(
    'handles manual tag "%s" and prerelease toggle %s',
    (inputReleaseTag, inputPrerelease, releaseTag, appVersion, isPrerelease) => {
      expect(
        version.resolveReleaseMetadata({
          ...push,
          eventName: 'workflow_dispatch',
          inputReleaseTag,
          inputPrerelease,
          existingTags: ['v0.3.0'],
        }),
      ).toEqual({ releaseTag, appVersion, shouldPublish: true, isPrerelease, makeLatest: !isPrerelease })
    },
  )

  it('rejects a multiline tag before writing GitHub outputs', () => {
    expect(() =>
      version.resolveReleaseMetadata({
        ...push,
        eventName: 'workflow_dispatch',
        inputReleaseTag: '0.4.0\nmake_latest=true',
      }),
    ).toThrow(/single line/i)
  })
})

describe('manifest sync', () => {
  const config = { version: '0.3.0', productName: 'FloeCut', plugin: { version: '2' } }
  const cargo = [
    '[workspace.package]',
    'version = "0.3.0"',
    '[package] # desktop app',
    'name = "floecut"',
    '  version  =  "0.3.0" # app',
    'rust-version = "1.77"',
    '[build-dependencies]',
    'tauri-build = { version = "2" }',
    '[dependencies]',
    'serde = { version = "1", features = ["derive"] }',
    '[dependencies.tauri]',
    'version = "0.3.0"',
    '',
  ].join('\r\n')

  it('changes only the top-level Tauri version and uses two spaces plus a final newline', () => {
    expect(version.syncTauriConfig(JSON.stringify(config), '0.4.0')).toBe(
      JSON.stringify({ ...config, version: '0.4.0' }, null, 2) + '\n',
    )
  })

  it('changes only package.version and preserves Cargo dependencies, comments and CRLF', () => {
    expect(version.syncCargoToml(cargo, '0.4.0')).toBe(cargo.replace('"0.3.0" # app', '"0.4.0" # app'))
    const dependenciesOnly = '[dependencies.serde]\nversion = "1"\n'
    expect(version.syncCargoToml(dependenciesOnly, '0.4.0')).toBe(dependenciesOnly)
  })

  it('syncs a temporary project and appends all five GitHub outputs from the CLI', () => {
    const dir = temporaryDirectory()
    const desktop = join(dir, 'src-tauri')
    const output = join(dir, 'github-output')
    fs.mkdirSync(desktop)
    fs.writeFileSync(join(dir, 'package.json'), '{"version":"0.3.0"}')
    fs.writeFileSync(join(desktop, 'tauri.conf.json'), JSON.stringify(config))
    fs.writeFileSync(join(desktop, 'Cargo.toml'), cargo)
    fs.writeFileSync(output, 'previous=kept\n')
    const result = runScript(dir, 'resolve-release-version.mjs', ['--sync'], {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      INPUT_RELEASE_TAG: '0.4.0-rc.1',
      INPUT_PRERELEASE: 'true',
      GITHUB_OUTPUT: output,
    })
    expect(result).toEqual({
      releaseTag: 'v0.4.0-rc.1',
      appVersion: '0.4.0',
      isPrerelease: true,
      shouldPublish: true,
      makeLatest: false,
    })
    expect(fs.readFileSync(output, 'utf8')).toBe(
      'previous=kept\nrelease_tag=v0.4.0-rc.1\napp_version=0.4.0\nis_prerelease=true\nshould_publish=true\nmake_latest=false\n',
    )
    expect(JSON.parse(fs.readFileSync(join(desktop, 'tauri.conf.json'), 'utf8'))).toEqual({
      ...config,
      version: '0.4.0',
    })
    expect(fs.readFileSync(join(desktop, 'Cargo.toml'), 'utf8')).toBe(
      cargo.replace('"0.3.0" # app', '"0.4.0" # app'),
    )
  })

  it('tolerates missing desktop manifests and missing Git metadata', () => {
    const dir = temporaryDirectory()
    fs.writeFileSync(join(dir, 'package.json'), '{"version":"1.2.3"}')
    const result = runScript(dir, 'resolve-release-version.mjs', ['--sync'], {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_REF_NAME: 'main',
      GIT_DIR: join(dir, 'missing.git'),
    })
    expect(result.releaseTag).toBe('v1.2.3')
    expect(fs.existsSync(join(dir, 'src-tauri'))).toBe(false)
  })
})

describe('Windows release staging', () => {
  const portableName = 'FloeCut-v0.3.0-windows-x64-portable.exe'
  const setupName = 'FloeCut-v0.3.0-windows-x64-setup.exe'

  function buildFixture() {
    const dir = temporaryDirectory()
    const targetDir = join(dir, 'release')
    const nsis = join(targetDir, 'bundle', 'nsis')
    const outDir = join(dir, 'release-assets')
    fs.mkdirSync(nsis, { recursive: true })
    const portablePath = join(targetDir, 'floecut.exe')
    const setupPath = join(nsis, 'FloeCut_0.3.0_x64-setup.exe')
    const portable = 'MZ' + 'p'.repeat(62)
    const setup = 'MZ' + 's'.repeat(129)
    fs.writeFileSync(portablePath, portable)
    fs.writeFileSync(setupPath, setup)
    const options = {
      targetDir,
      outDir,
      fallbackDirs: [],
      releaseTag: 'v0.3.0',
      appVersion: '0.3.0',
      sha: 'a1b2c3d456789',
      runNumber: '12',
      repo: 'Aminark/FloeCut',
    }
    return { dir, options, portablePath, setupPath, portable, setup }
  }

  it('copies the two binaries and writes exact, sorted SHA-256 entries and bilingual notes', () => {
    const { options, portable, setup } = buildFixture()
    const { outDir } = options
    const manifest = staging.stageWindowsRelease(options)
    expect(fs.readdirSync(outDir).sort()).toEqual([
      portableName,
      setupName,
      'RELEASE_NOTES.md',
      'SHA256SUMS.txt',
    ])
    expect(fs.readFileSync(join(outDir, portableName), 'utf8')).toBe(portable)
    expect(fs.readFileSync(join(outDir, setupName), 'utf8')).toBe(setup)
    const hash = (data: string) => createHash('sha256').update(data).digest('hex')
    const lines = `${hash(portable)}  ${portableName}\n${hash(setup)}  ${setupName}\n`
    expect(fs.readFileSync(join(outDir, 'SHA256SUMS.txt'), 'utf8')).toBe(lines)
    expect(manifest).toMatchObject({
      portableName,
      setupName,
      checksums: { [portableName]: hash(portable), [setupName]: hash(setup) },
    })
    const notes = fs.readFileSync(join(outDir, 'RELEASE_NOTES.md'), 'utf8')
    for (const text of [
      'Portable',
      '绿色便携版',
      'Setup',
      'Windows 安装包',
      'Windows 10/11 x64',
      'WebView2 bootstrapper',
      'Get-FileHash',
      'SHA-256',
      'SHA256SUMS.txt',
      lines,
      'Version \`0.3.0\`',
      'Tag \`v0.3.0\`',
      'Commit \`a1b2c3d456789\`',
      'Run \`12\`',
      `https://github.com/Aminark/FloeCut/releases/download/v0.3.0/${portableName}`,
      `https://github.com/Aminark/FloeCut/releases/download/v0.3.0/${setupName}`,
    ])
      expect(notes).toContain(text)
  })

  it('finds mixed-case filenames together in a fallback target and prefers the NSIS setup', () => {
    const { dir, options, portablePath, setupPath } = buildFixture()
    const mixed = join(options.targetDir, 'FloeCut.EXE')
    fs.renameSync(portablePath, mixed)
    fs.writeFileSync(join(options.targetDir, 'bundle', 'nsis', 'auxiliary.exe'), 'MZ')
    expect(staging.findBuildArtifacts(dir, [options.targetDir])).toEqual({
      portablePath: mixed,
      setupPath,
    })
    fs.unlinkSync(mixed)
    expect(() => staging.findBuildArtifacts(options.targetDir, [])).toThrow(/floecut\.exe/i)
  })

  it('selects the requested installer over older versions left in a reused build directory', () => {
    const { options, setup } = buildFixture()
    const old = join(options.targetDir, 'bundle', 'nsis', 'FloeCut_0.2.0_x64-setup.exe')
    fs.writeFileSync(old, 'MZ' + 'x'.repeat(64))
    staging.stageWindowsRelease(options)
    expect(fs.readFileSync(join(options.outDir, setupName), 'utf8')).toBe(setup)
  })

  it('hashes the final partial block of a binary larger than 1 MiB', () => {
    const { portablePath } = buildFixture()
    const binary = 'MZ' + 'x'.repeat(1024 * 1024) + 'tail'
    fs.writeFileSync(portablePath, binary)
    expect(staging.sha256File(portablePath)).toBe(createHash('sha256').update(binary).digest('hex'))
  })

  it('rejects missing, short, and non-MZ files and honors the configurable minimum', () => {
    const { dir, portablePath } = buildFixture()
    expect(() => staging.validatePeBinary(join(dir, 'absent.exe'))).toThrow()
    expect(() => staging.validatePeBinary(portablePath, 65)).toThrow(/65 bytes/)
    fs.writeFileSync(portablePath, 'MZ')
    expect(() => staging.validatePeBinary(portablePath)).toThrow(/64 bytes/)
    expect(() => staging.validatePeBinary(portablePath, 2)).not.toThrow()
    fs.writeFileSync(portablePath, 'ZZ' + 'a'.repeat(62))
    expect(() => staging.validatePeBinary(portablePath)).toThrow(/MZ/)
  })

  it('validates the installer before replacing any previous release assets', () => {
    const { options, setupPath } = buildFixture()
    fs.mkdirSync(options.outDir)
    const last = join(options.outDir, 'SHA256SUMS.txt')
    fs.writeFileSync(last, 'previous checksums')
    fs.writeFileSync(setupPath, 'invalid'.repeat(16))
    expect(() => staging.stageWindowsRelease(options)).toThrow(/MZ/)
    expect(fs.readFileSync(last, 'utf8')).toBe('previous checksums')
    expect(fs.readdirSync(options.outDir)).toEqual(['SHA256SUMS.txt'])
  })

  it('cleans old releases and makes custom tags safe for Windows filenames', () => {
    const { options } = buildFixture()
    staging.stageWindowsRelease(options)
    const next = staging.stageWindowsRelease({ ...options, releaseTag: 'vpreview/x64' })
    expect(next.portableName).toBe('FloeCut-vpreview-x64-windows-x64-portable.exe')
    expect(fs.readdirSync(options.outDir).sort()).toEqual([
      next.portableName,
      next.setupName,
      'RELEASE_NOTES.md',
      'SHA256SUMS.txt',
    ])
    expect(fs.readFileSync(join(options.outDir, 'RELEASE_NOTES.md'), 'utf8')).toContain(
      'Tag \`vpreview/x64\`',
    )
  })

  it('refuses to include or delete unrelated executables in the upload directory', () => {
    const { options } = buildFixture()
    fs.mkdirSync(options.outDir)
    const unrelated = join(options.outDir, 'other.exe')
    fs.writeFileSync(unrelated, 'keep me')
    expect(() => staging.stageWindowsRelease(options)).toThrow(/unrelated executables/)
    expect(fs.readFileSync(unrelated, 'utf8')).toBe('keep me')
  })

  it('enforces the CI size threshold and picks up GitHub metadata or explicit CLI flags', () => {
    const { dir, options } = buildFixture()
    const args = [
      '--tag',
      'v0.3.0',
      '--version',
      '0.3.0',
      '--target-dir',
      'release',
      '--out-dir',
      'release-assets',
    ]
    const env = {
      CI: 'true',
      GITHUB_REPOSITORY: 'owner/repo',
      GITHUB_SHA: 'abc1234',
      GITHUB_RUN_NUMBER: '78',
    }
    const run = (...extra: string[]) =>
      runScript(dir, 'stage-windows-release.mjs', [...args, ...extra], env)
    expect(() => run()).toThrow(/1048576/)
    expect(fs.existsSync(options.outDir)).toBe(false)
    expect(run('--min-bytes', '64').portableName).toBe(portableName)
    const readNotes = () => fs.readFileSync(join(options.outDir, 'RELEASE_NOTES.md'), 'utf8')
    expect(readNotes()).toContain('github.com/owner/repo/')
    expect(readNotes()).toContain('Commit \`abc1234\`')
    expect(readNotes()).toContain('Run \`78\`')
    run('--min-bytes', '64', '--repo', 'new/repo', '--sha', 'def4567', '--run-number', '79')
    expect(readNotes()).toContain('github.com/new/repo/')
    expect(readNotes()).toContain('Commit \`def4567\`')
    expect(readNotes()).toContain('Run \`79\`')
  })
})

describe('desktop icons', () => {
  const read = (file: string) => fs.readFileSync(join(root, 'src-tauri', 'icons', file))

  it.each([
    ['32x32.png', 32],
    ['128x128.png', 128],
    ['128x128@2x.png', 256],
    ['icon.png', 512],
  ] as const)('%s has a PNG signature and a square 8-bit RGBA header', (file, size) => {
    const png = read(file)
    expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a')
    expect(png.toString('ascii', 12, 16)).toBe('IHDR')
    expect(png.readUInt32BE(16)).toBe(size)
    expect(png.readUInt32BE(20)).toBe(size)
    expect(png[24]).toBe(8)
    expect(png[25]).toBe(6) // PNG color type 6 is RGBA.
  })

  it('icon.ico has all seven Windows resolutions and every frame fits in the file', () => {
    const ico = read('icon.ico')
    expect(ico.toString('hex', 0, 6)).toBe('000001000700')
    const sizes = []
    for (let i = 0; i < 7; i++) {
      const entry = 6 + i * 16
      const width = ico[entry] || 256
      const height = ico[entry + 1] || 256
      expect(height).toBe(width)
      sizes.push(width)
      const bytes = ico.readUInt32LE(entry + 8)
      const offset = ico.readUInt32LE(entry + 12)
      expect(bytes).toBeGreaterThan(0)
      expect(offset).toBeGreaterThanOrEqual(6 + 7 * 16)
      expect(offset + bytes).toBeLessThanOrEqual(ico.length)
    }
    expect(sizes.sort((a, b) => a - b)).toEqual([16, 24, 32, 48, 64, 128, 256])
  })
})
