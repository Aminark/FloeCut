import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const versionPrefix = /^v?((?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2})(?!\d)/
const versionSuffix = /^(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i

export function normalizeBaseVersion(versionStr) {
  const value = String(versionStr).trim()
  const match = versionPrefix.exec(value)
  if (!match || !versionSuffix.test(value.slice(match[0].length))) {
    throw new Error(`Invalid version "${value}". Expected MAJOR.MINOR.PATCH with optional suffixes.`)
  }
  return match[1]
}

function chooseReleaseTag(appVersion, existingTags, runNumber, sha) {
  const tags = new Set(existingTags)
  const base = `v${appVersion}`
  if (!tags.has(base)) return base

  const build = `${base}-build.${runNumber}`
  if (!tags.has(build)) return build

  const fallback = sha ? `${build}.${sha.slice(0, 7)}` : build
  let tag = fallback
  for (let i = 1; tags.has(tag); i++) tag = `${fallback}.${i}`
  return tag
}

export function resolveReleaseMetadata({
  packageVersion,
  eventName = 'push',
  ref = '',
  refName,
  runNumber,
  sha,
  existingTags,
  inputReleaseTag = '',
  inputPrerelease,
}) {
  const run = runNumber || 1
  const manual = eventName === 'workflow_dispatch'
  const requestedTag = manual && inputReleaseTag?.trim()
  const tagPush =
    eventName === 'push' && (ref?.startsWith('refs/tags/') || (!ref && /^v\d+\./.test(refName)))
  const shouldPublish = eventName === 'push' || manual
  let appVersion
  let releaseTag
  let isPrerelease = manual && String(inputPrerelease).toLowerCase() === 'true'

  if (tagPush) {
    releaseTag = refName || ref.slice('refs/tags/'.length)
    appVersion = normalizeBaseVersion(releaseTag)
    isPrerelease = releaseTag.includes('-')
  } else if (requestedTag) {
    releaseTag = requestedTag.startsWith('v') ? requestedTag : `v${requestedTag}`
    appVersion = versionPrefix.exec(releaseTag)?.[1] ?? normalizeBaseVersion(packageVersion)
  } else {
    appVersion = normalizeBaseVersion(packageVersion)
    if (eventName === 'pull_request') {
      releaseTag = `v${appVersion}-pr.${run}`
      isPrerelease = true
    } else {
      // Generated build tags are stable releases despite their hyphenated suffix.
      releaseTag = chooseReleaseTag(appVersion, existingTags, run, sha)
    }
  }

  if (/[\r\n]/.test(releaseTag)) throw new Error('Release tags must be a single line.')
  const makeLatest = shouldPublish && !isPrerelease
  return { releaseTag, appVersion, isPrerelease, shouldPublish, makeLatest }
}

export function syncTauriConfig(jsonText, appVersion) {
  const config = JSON.parse(jsonText)
  config.version = appVersion
  return JSON.stringify(config, null, 2) + '\n'
}

export function syncCargoToml(tomlText, appVersion) {
  let inPackage = false
  return tomlText.replace(/^[^\r\n]+/gm, (line) => {
    if (/^\s*\[/.test(line)) inPackage = /^\s*\[\s*package\s*\]\s*(?:#.*)?$/.test(line)
    if (!inPackage) return line
    return line.replace(
      /^(\s*version\s*=\s*)(['"])[^'"]*\2/,
      (_, prefix, quote) => `${prefix}${quote}${appVersion}${quote}`,
    )
  })
}

function listTags() {
  try {
    return execFileSync('git', ['tag', '-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .filter(Boolean)
  } catch {
    return []
  }
}

function main() {
  const { env } = process
  const metadata = resolveReleaseMetadata({
    packageVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
    eventName: env.GITHUB_EVENT_NAME,
    ref: env.GITHUB_REF,
    refName: env.GITHUB_REF_NAME,
    runNumber: env.GITHUB_RUN_NUMBER,
    sha: env.GITHUB_SHA,
    existingTags: listTags(),
    inputReleaseTag: env.INPUT_RELEASE_TAG,
    inputPrerelease: env.INPUT_PRERELEASE,
  })

  if (process.argv.includes('--sync')) {
    for (const [file, sync] of [
      ['src-tauri/tauri.conf.json', syncTauriConfig],
      ['src-tauri/Cargo.toml', syncCargoToml],
    ]) {
      if (existsSync(file)) writeFileSync(file, sync(readFileSync(file, 'utf8'), metadata.appVersion))
    }
  }

  if (env.GITHUB_OUTPUT) {
    const outputs = [
      `release_tag=${metadata.releaseTag}`,
      `app_version=${metadata.appVersion}`,
      `is_prerelease=${metadata.isPrerelease}`,
      `should_publish=${metadata.shouldPublish}`,
      `make_latest=${metadata.makeLatest}`,
    ]
    appendFileSync(env.GITHUB_OUTPUT, outputs.join('\n') + '\n')
  }
  console.log(JSON.stringify(metadata, null, 2))
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) main()
