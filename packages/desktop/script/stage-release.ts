import { mkdir, readdir, rename } from "node:fs/promises"
import path from "node:path"

/**
 * Moves the installers in `dist` to `dist/release/<version>/` and writes the update manifests beside that folder.
 * electron-builder names installers in latest*.yml by file name alone, so every release would overwrite the last one;
 * with the version in front each keeps its own folder, while the manifests stay at the address installed apps read.
 * Returns the manifests' names.
 */
export async function stageRelease(dist: string, version: string) {
  const files = await readdir(dist)
  const installers = files.filter((name) => name.startsWith("codev-code-desktop-"))

  if (installers.length === 0) throw new Error(`No installers in ${dist}`)
  const release = path.join(dist, "release")
  await mkdir(path.join(release, version), { recursive: true })
  await Promise.all(installers.map((name) => rename(path.join(dist, name), path.join(release, version, name))))

  const manifests = files.filter((name) => /^latest(-\w+)*\.yml$/.test(name))

  for (const manifest of manifests) {
    const text = await Bun.file(path.join(dist, manifest)).text()
    const named = [...text.matchAll(/^\s*(?:- )?(?:url|path): (\S+)$/gm)].map((match) => match[1])
    const missing = named.filter((name) => !installers.includes(name))

    if (named.length === 0 || missing.length > 0)
      throw new Error(`${manifest} does not name the installers of this build: ${missing.join(", ")}`)
    await Bun.write(
      path.join(release, manifest),
      text.replace(/^(\s*(?:- )?(?:url|path): )(\S+)$/gm, `$1${version}/$2`),
    )
  }

  return manifests
}
