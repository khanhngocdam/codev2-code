import path from "node:path"
import { Arch, type Configuration } from "electron-builder"
import { NativeArch } from "../../script/native-arch"
import { getConfig } from "./electron-builder.config"
import { previewBinding } from "./script/preview-binding"
import { CLI_BINARIES, resolveChannel } from "./script/utils"

// The one address an installed app checks for updates, baked into its app-update.yml: Codev v1's feed, so that installed
// v1 apps update to this one, which has v1's app ID. The manifests sit here and name installers under <version>/, which
// script/release.ts arranges. Base64 like every other netmind host in shipped source.
const FEED_URL = `${atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4=")}/codev-storage/codev`

// Fork-only: packages x64 and ARM64 of one system in a single electron-builder run, as Codev v1 does, which is what
// makes the universal macOS app and the Windows installer for both architectures possible. electron-builder.config.ts
// packages one architecture; script/release.ts prepares the inputs of this one.
export function getReleaseConfig(os: string = process.platform): Configuration {
  const base = new Map(
    CLI_BINARIES.filter((item) => item.os === os).map((item) => {
      // getConfig reads its architecture from here; its afterPack then checks the packaged CLI and node-pty against it.
      process.env.OPENCODE_TARGET = item.target

      return [item.cpu, getConfig()] as const
    }),
  )

  const config = base.get("x64")

  if (!config) throw new Error(`Unsupported platform: ${os}`)

  return {
    ...config,
    // Only prod updates itself (packages/gui-plugins/src/updater/main.ts); beta and dev are test builds.
    publish:
      resolveChannel() === "prod"
        ? {
            provider: "generic",
            url: FEED_URL,
            // Otherwise the channel comes from the version's prerelease part, which names the manifest 5.yml for 2.3.0-5.
            channel: "latest",
            // MinIO answers a multipart range request with the whole file.
            useMultipleRangeRequest: false,
          }
        : null,
    // The x64 config keeps only x64's native packages, but the ARM64 app is packed from these same lists.
    files: [
      ...[config.files ?? []]
        .flat()
        .filter((item) => !String(item).includes("/@lydell/node-pty-") && !String(item).includes("/@yuuang/ffi-rs-")),
      ...CLI_BINARIES.filter((item) => item.os !== os).map(
        (item) => `!**/node_modules/@lydell/node-pty-${item.os}-${item.cpu}{,/**/*}`,
      ),
      `!**/node_modules/@yuuang/ffi-rs-!(${CLI_BINARIES.filter((item) => item.os === os)
        .map((item) => previewBinding(item.os, item.cpu))
        .join("|")}){,/**/*}`,
    ],
    asarUnpack: ["**/node_modules/ffi-rs/**/*", "**/node_modules/@yuuang/ffi-rs-*/**/*"],
    extraResources: [
      {
        from: "dist/cli/${arch}",
        to: "",
        filter: ["opencode-cli", "opencode-cli.exe", "opencode-cli.version"],
      },
    ],
    afterPack: async (context) => {
      if (context.arch !== Arch.universal) {
        const check = base.get(Arch[context.arch])?.afterPack

        if (!(check instanceof Function)) throw new Error(`Unsupported desktop architecture: ${Arch[context.arch]}`)

        return check(context)
      }

      // The x64 and ARM64 apps passed the check above before they were merged into this one.
      const resources = context.packager.getResourcesDir(context.appOutDir)

      await NativeArch.verify(path.join(resources, "opencode-cli"), "x64")
      await NativeArch.verify(path.join(resources, "opencode-cli"), "arm64")
    },
    mac: {
      ...config.mac,
      // Both apps carry both node-pty packages, byte for byte the same, so there is nothing to merge in them.
      x64ArchFiles: "**/app.asar.unpacked/node_modules/**",
      // An ad-hoc signature is the least Apple Silicon needs to run the app. It has no team, so the hardened runtime
      // would refuse to load the app's own libraries; turn it back on together with a Developer ID certificate.
      identity: "-",
      hardenedRuntime: false,
    },
  }
}

export default getReleaseConfig()
