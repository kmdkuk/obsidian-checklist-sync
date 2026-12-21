// Adds the manifest version to versions.json, which tells Obsidian the minimum app version of
// each release. tagpr runs this after it bumps the version (see .tagpr).
import { readFileSync, writeFileSync } from 'node:fs'

/** Returns a copy of `versions` that maps `version` to `minAppVersion`. */
export function addVersion(
  versions: Readonly<Record<string, string>>,
  version: string,
  minAppVersion: string,
): Record<string, string> {
  return { ...versions, [version]: minAppVersion }
}

/** Returns the text of versions.json, formatted as Biome formats it. */
export function formatVersions(versions: Readonly<Record<string, string>>): string {
  return `${JSON.stringify(versions, null, 2)}\n`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string')
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function main(): void {
  const manifest = readJson('manifest.json')
  if (
    !isRecord(manifest) ||
    typeof manifest['version'] !== 'string' ||
    typeof manifest['minAppVersion'] !== 'string'
  ) {
    throw new Error('manifest.json must have string "version" and "minAppVersion"')
  }
  const versions = readJson('versions.json')
  if (!isStringRecord(versions)) {
    throw new Error('versions.json must map versions to minAppVersion strings')
  }
  const updated = addVersion(versions, manifest['version'], manifest['minAppVersion'])
  writeFileSync('versions.json', formatVersions(updated))
}

if (import.meta.main) {
  main()
}
