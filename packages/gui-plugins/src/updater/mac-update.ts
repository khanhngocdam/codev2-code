import { execFile, spawn } from "node:child_process"
import { closeSync, openSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { promisify } from "node:util"

// Fork-only, from Codev v1: macOS updates for builds Squirrel.Mac refuses to install.
//
// electron-updater hands a downloaded update to Squirrel.Mac, which checks the new app against the running app's
// designated requirement. Only an Apple Developer ID gives an app one that its next version also meets, and Codev2 is
// signed ad-hoc, so Squirrel.Mac rejects every update. This does its work instead: unpack the zip that electron-updater
// downloaded and verified (sha512 in latest-mac.yml) beside the installed app and, once the app has exited, swap the
// two and start the new one. Everything likely to fail (no room, no permission) happens while the app still runs, so
// the user sees an error instead of losing the app.

const execFileAsync = promisify(execFile)

/** Whether a Developer ID or another real certificate signed the app, read from `codesign --display --verbose=2`. */
export function signedWithCertificate(report: string) {
  return /^Authority=/m.test(report)
}

/** False for an ad-hoc signed app and for one that `codesign` cannot read. */
export function isSigned(app: string) {
  return execFileAsync("codesign", ["--display", "--verbose=2", app]).then(
    // codesign reports on stderr.
    (result) => signedWithCertificate(result.stderr),
    () => false,
  )
}

/** The .app that holds `executable`, which is <name>.app/Contents/MacOS/<name>. */
export function appBundlePath(executable: string) {
  return resolve(executable, "../../..")
}

/**
 * Unpacks the app in `zip` beside `app` and returns its path. It replaces what an earlier attempt left there. `ditto`
 * is what Finder uses: it keeps the symlinks and permissions inside the app.
 */
export async function stageMacUpdate(input: { readonly zip: string; readonly app: string }) {
  const scratch = await mkdtemp(join(tmpdir(), "codev2-update-"))

  try {
    await execFileAsync("ditto", ["-x", "-k", input.zip, scratch])
    const name = (await readdir(scratch)).find((entry) => entry.endsWith(".app"))

    if (!name) throw new Error(`No application found in ${basename(input.zip)}`)
    const staged = join(dirname(input.app), `.${basename(input.app)}.update`)
    await rm(staged, { recursive: true, force: true })
    // fs.rename fails when the temporary directory is on another volume; mv copies.
    await execFileAsync("mv", [join(scratch, name), staged])

    return staged
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

// Keeps the old app until the new one is in place, so a failed second move puts it back.
const swapScript = `
set -u
app="$1"; staged="$2"; pid="$3"; zip="$4"; relaunch="$5"
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 300 ]; then echo "timed out waiting for pid $pid to exit"; exit 1; fi
  sleep 0.2
done
old="$app.old.$$"
mv "$app" "$old" || { echo "could not move aside $app"; exit 1; }
if ! mv "$staged" "$app"; then
  echo "could not move $staged into place; restoring"
  mv "$old" "$app"
  exit 1
fi
rm -rf "$old"
rm -f "$zip"
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
echo "installed $app"
if [ "$relaunch" = "1" ]; then open "$app"; fi
`

/**
 * Starts a process that outlives the app: it waits for `pid` to exit, puts `staged` in place of `app` and deletes `zip`,
 * the download that `staged` came from.
 */
export function swapMacUpdate(input: {
  readonly app: string
  readonly staged: string
  readonly zip: string
  readonly pid: number
  readonly log: string
  readonly relaunch: boolean
}) {
  const log = openSync(input.log, "a")

  const child = spawn(
    "/bin/sh",
    [
      "-c",
      swapScript,
      "codev2-update",
      input.app,
      input.staged,
      String(input.pid),
      input.zip,
      input.relaunch ? "1" : "0",
    ],
    { detached: true, stdio: ["ignore", log, log] },
  )

  closeSync(log)
  child.unref()

  return child
}
