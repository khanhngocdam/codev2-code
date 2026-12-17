import { chmod } from "node:fs/promises"
import path from "node:path"
import { gunzipSync, inflateRawSync } from "node:zlib"
import { RipgrepBinary } from "../../core/src/ripgrep/binary"
import { NativeArch } from "../../../script/native-arch"

// Codev: puts ripgrep beside the CLI executable, where core's ripgrep/binary.ts looks first, as Codev v1 did for
// Windows. File search, `@` mentions and the agent's grep and glob tools need rg, and the runtime download from GitHub
// is what corporate networks block. It is the release and hash that runtime download pins, and every target is
// extracted in memory because Linux cross-compiles the Windows CLI and has no zip-capable tar.
export async function bundleRipgrep(target: { readonly os: string; readonly arch: "arm64" | "x64" }, bin: string) {
  const key = `${target.arch}-${target.os}`
  if (!(key in RipgrepBinary.PLATFORM)) throw new Error(`No ripgrep release for ${key}`)

  const windows = target.os === "win32"
  const file = path.join(bin, windows ? "rg.exe" : "rg")
  await Bun.write(file, await download(key as keyof typeof RipgrepBinary.PLATFORM))
  if (!windows) await chmod(file, 0o755)
  await NativeArch.verify(file, target.arch)
}

// The x64 targets (baseline, musl) share one download.
const downloads = new Map<string, Promise<Uint8Array>>()

function download(key: keyof typeof RipgrepBinary.PLATFORM) {
  const cached = downloads.get(key)
  if (cached) return cached

  const started = fetchRipgrep(key)
  downloads.set(key, started)

  return started
}

async function fetchRipgrep(key: keyof typeof RipgrepBinary.PLATFORM) {
  const config = RipgrepBinary.PLATFORM[key]
  const filename = `ripgrep-${RipgrepBinary.VERSION}-${config.platform}.${config.extension}`
  const url = `https://github.com/BurntSushi/ripgrep/releases/download/${RipgrepBinary.VERSION}/${filename}`

  console.log(`bundling ${filename}`)
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`ripgrep download failed (${response.status}): ${url}`)

  const archive = new Uint8Array(await response.arrayBuffer())
  RipgrepBinary.verify(archive, filename, config.sha256)

  const member = `ripgrep-${RipgrepBinary.VERSION}-${config.platform}/${config.extension === "zip" ? "rg.exe" : "rg"}`
  const extracted = config.extension === "zip" ? fromZip(archive, member) : fromTarGz(archive, member)
  if (!extracted) throw new Error(`${filename} does not contain ${member}`)

  return extracted
}

// The archive's hash is pinned, so only the layout that release uses has to be read: no ZIP64, encryption or spanning.
function fromZip(zip: Uint8Array, member: string) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const end = endOfCentralDirectory(view)

  for (let index = 0, entry = view.getUint32(end + 16, true); index < view.getUint16(end + 10, true); index++) {
    const nameLength = view.getUint16(entry + 28, true)

    if (new TextDecoder().decode(zip.subarray(entry + 46, entry + 46 + nameLength)) === member) {
      const local = view.getUint32(entry + 42, true)
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const data = zip.subarray(start, start + view.getUint32(entry + 20, true))
      const method = view.getUint16(entry + 10, true)

      if (method === 0) return data.slice()

      if (method === 8) return new Uint8Array(inflateRawSync(data))

      throw new Error(`ripgrep zip uses unsupported compression method ${method}`)
    }

    entry += 46 + nameLength + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true)
  }
}

// The end record sits in the last 64 KiB plus its own 22 bytes, behind an optional comment.
function endOfCentralDirectory(view: DataView) {
  for (let offset = view.byteLength - 22; offset >= Math.max(0, view.byteLength - 65_557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset
  }

  throw new Error("ripgrep zip has no central directory")
}

function fromTarGz(archive: Uint8Array, member: string) {
  const tar = new Uint8Array(gunzipSync(archive))
  const text = (start: number, length: number) =>
    new TextDecoder().decode(tar.subarray(start, start + length)).replace(/\0.*$/s, "")

  for (let offset = 0; offset + 512 <= tar.length; ) {
    const name = text(offset, 100)
    if (!name) return

    const size = parseInt(text(offset + 124, 12).trim() || "0", 8)
    const prefix = text(offset + 345, 155)
    const type = text(offset + 156, 1)
    // Regular files only: a pax header for the same path carries its name too.
    if ((type === "" || type === "0") && (prefix ? `${prefix}/${name}` : name) === member)
      return tar.slice(offset + 512, offset + 512 + size)

    offset += 512 + Math.ceil(size / 512) * 512
  }
}
