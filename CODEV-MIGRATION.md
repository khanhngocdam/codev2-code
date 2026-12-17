# Codev2 migration

Target: OpenCode 2.3.0 at the commit pinned in `codev.upstream.json`.
Source: Codev 1.18.23-9. Keep the v2 UI and integrate existing backend services.
Experimental command: `codev2`; the v1 CLI remains installed independently. The prod desktop app updates v1's in place.

## Status

| Area | State | Acceptance gate |
| --- | --- | --- |
| Fork governance | Implemented, verification pending | Missing divergence fails CI; upstream history retained |
| Brand and isolated CLI/service | Implemented, verification pending | Run alongside v1 without shared state or ports |
| Desktop identity and updates | Implemented, verification pending | Prod installs and updates over v1 (v1's app ID and feed) with its own data folder; dev/beta and deep links never target v1 or upstream |
| Gateway/SSO | Implemented (package + CLI `configure` + TUI `DialogConfigure`); desktop `codev-account` GUI plugin (SSO log in/out, key pre-flight, expired-session hold) typechecked and bundled, not exercised live | Configure, login, models and expired-key recovery on v2 |
| SkillHub/Stack/Office/CodeGraph | Implemented (package + CLI `skill`/`codegraph`; v1's server routes ported as experimental `/api/experimental/skillhub` with a route test; v1's Skill Hub UI ported as the `codev-skillhub` GUI plugin, a dialog opened from the sidebar above Settings; not exercised against the live hub; TUI Skill Stack dialog still follow-up) | Install/use/update against existing services |
| Upload/statistics | Implemented (package + CLI; server stats reader uses v2 `/api/session` adapter) | v2 adapter, backend payload compatibility, opt-out and deduplication |
| Sandbox and Code/Work | Preview stub (`sandboxPreviewAvailability`; no VM/IPC yet) | Guest v2 server, mounts, broker, lifecycle and permission checks |
| Remaining v1 divergences | Classified (covered/port/drop/review; none pending) | Every source inventory row classified with evidence |
| Migration | Desktop prod imports v1 chats on first start (`V1History.importOnce` snapshot, upstream V1 migration converts it; checked on one real v1 1.18.23 database, 99/99 sessions); CLI `codev2 migrate-v1` stays a dev-only snapshot | Snapshot import, warnings and idempotence; source untouched |
| VS Code and release artifacts | VS Code preview pack script (`sdks/vscode/script/pack-codev2.ts`); release publish still off | Isolated VSIX/CLI/desktop artifacts, no automatic publication |

## Phase 1 coverage (brand + isolation)

These v1 inventory rows are classified as covered by the Codev2 identity work
(or intentionally deferred to a later phase). Status lives in
`codev-v1-inventory.json`.

- Root / data dir rename → `codev2` via `packages/util/src/global.ts`
- CLI bin / help naming → `codev2`
- Brand package + prompt rebrand
- Visual brand: red codev wordmark/"C" in TUI, CLI, web, desktop and OAuth page; v1 app icons and favicons;
  Roboto/Roboto Mono only with Monotype names patched out (font directive). Typechecked and unit-tested; not yet
  checked visually in a built desktop app. The new-session interactive wordmark game is replaced by a static logo.
- Product name in the CLI, TUI, server and web UI: "Codev Code 2.0" and `codev2 <command>` wherever users read them; the web
  UI rebrands every locale's dictionary at load (`brandDictionary`), and docs, help and bug-report links go to the Codev
  docs and the fork's issues (v1 rows v1-098, v1-100, v1-104, v1-105, v1-137). Unit-tested and typechecked; e2e not run
  and not yet checked visually in a browser or desktop build.
- CLI/TUI v1 parity: startup gateway key check (silent re-mint, forced sign-in gate on a dead SSO session, configure
  on a refused key), sign-in nudge, stats push spawned at TUI/`run`/`mini` launch, OpenCode Zen/Go hidden from
  `auth login/list`, custom OpenAI-compatible provider in `/configure`, `codev2 codegraph enable|disable|status`,
  `codev2` in user-facing command hints. Unit-tested; not yet exercised against the live gateway.
- Signed AIGW requests (v1 parity): the server adds the gateway's six `X-Client-*` / `X-Request-Source` headers to
  requests bound for AIGW, as app `codev2-code`, when the build or environment carries `CODEV_CLIENT_REF_KEY`.
  Unit-tested and checked end to end against a fake gateway; not yet verified by AIGW, which does not check them yet.
- CLI updates (v1 parity): npm `codev2-code` dist-tag check, TUI notification and `/update`, `codev2 upgrade`;
  silent same-minor install only under `autoupdate: true`. Not yet verified with a real npm release on Windows.
- Desktop updates (v1 parity): the `desktop-release` workflow builds v1's files and layout, and prod builds update from
  v1's feed in its MinIO bucket and have v1's app ID, so installed v1 apps update to them. Macs without an Apple certificate use v1's swap instead of
  Squirrel.Mac. Unit-tested; not yet verified with a real release on any system.
- Desktop SSO (v1 rows v1-034, v1-225): the built-in GUI plugin `packages/gui-plugins/src/codev-account` ports v1's
  configure gate and setup dialog (Login with SSO, Custom provider, Connect provider; the SSO step with link,
  open/copy and paste-back; a manual key when the gateway refuses one; the default model), v1's sidebar Settings row and account entry
  (Log in row; initials avatar with name and a menu of email, Help, Log out) through a new built-in `sidebar.footer`
  slot, the Log in/Configure command and menu item, and the once-per-launch key check (silent re-mint). The gate holds
  every window while no provider is set up or while the SSO session is expired (IdP-rejected refresh token, about 30
  days; or signed out with an SSO-issued key, which holds at once rather than at the next launch, as asked). Connect
  provider closes the setup dialog before the app's connect dialog opens (v1 stacked them; v2 cannot), and the gate
  returns if nothing was connected. The vertical tab layout, with its left sidebar, is now the default, as v1's sidebar
  was. Typechecked, linted and bundled into the desktop build; not yet exercised against the live gateway and IdP, and
  no e2e case covers it.
- Not ported yet: a v1 session import for the CLI (`migrate-v1`
  only stages a snapshot and stays dev-only; the desktop imports on first start), the desktop first-run gate that opens setup when no provider is
  connected, the desktop usage-reporting sign-in nudge, v1's sidebar sections themselves (v2's vertical sidebar
  replaces them), and the desktop-only sandbox (Work).
- Desktop app IDs, deep links, updater isolation
- Service discovery / ports under Codev2 state
- Fork governance files (`DIVERGENCES.md`, check scripts, CI)

## Implementation constraints

- Keep `@opencode/*` identifiers and upstream config semantics where they are contracts.
- Use the existing v2 migration only on a copy of v1 data, after fixture verification.
- Port `codev-brand`, `codev-gateway`, `codev-skillhub`, `codev-upload`, then
  `codev-sandbox`; adapt consumers to v2 rather than copying v1 session execution.
- New HTTP groups are experimental. Regenerate clients, never edit generated code.
- New behavior uses the existing v2 feature-flag mechanism until verified for release.
- Preserve v2 locales, typography, UI state machines and durable session semantics.
- Final verification includes package tests, `bun run check`, live TUI and desktop,
  platform packaging, and an upstream-sync rehearsal.

## VS Code

The upstream extension in `sdks/vscode` (`sst-dev.opencode`, `opencode.*` commands) is not renamed.
`sdks/vscode/script/pack-codev2.ts` stages an isolated preview in `sdks/vscode/dist-codev2/`:
extension `codev.codev2`, display name `Codev Code 2.0`, commands `codev2.*`, terminal and binary `codev2`.
Nothing is published automatically.

```sh
cd sdks/vscode
bun install
bun script/pack-codev2.ts          # stage dist-codev2/ only (patched package.json and src/extension.ts)
bun script/pack-codev2.ts --vsix   # also bundle with esbuild and package dist-codev2/*.vsix with vsce
code --install-extension dist-codev2/codev2-*.vsix
```

The extension opens a terminal and runs `codev2`, so install the preview CLI first. Verify the VSIX
installs next to Codev v1 and OpenCode without sharing commands or keybindings before marking this done.

## Inventory classification

`codev-v1-inventory.json` rows use `covered` (implemented in v2), `port` (needs v2 integration),
`drop` (not applicable to the fork), or `review` (needs manual comparison against v2). No row is `pending`.
`review` rows are not evidence of implementation.

## First build (`2.3.0-1`)

Version rule matches Codev v1: upstream base + fork revision suffix.

```sh
bun bump 2.3.0-1
# or: bun bump   # auto → 2.3.0-1 from 2.3.0

# CLI (all platforms for npm; use --single --baseline for local/desktop-only)
cd packages/cli
$env:OPENCODE_VERSION="2.3.0-1"
$env:OPENCODE_CHANNEL="latest"
bun run build

# Desktop (requires CLI dist above, prefers baseline)
cd ../desktop
$env:OPENCODE_VERSION="2.3.0-1"
$env:OPENCODE_CHANNEL="latest"
bun run build
bun run pack

# npm (requires npm login; dist already built → --skip-build)
cd ../cli
bun run release -- --skip-build
# users: npm i -g codev2-code && codev2
```