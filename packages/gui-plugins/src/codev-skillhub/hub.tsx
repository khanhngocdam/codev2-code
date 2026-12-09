import { createSignal, For, Match, Show, Switch } from "solid-js"
import type { OpenCodeClient, SkillHubCard, SkillStackCard } from "@opencode/client/promise"
import { createLatest, usePlugin } from "@opencode/plugin/gui"
import type { Browse, Domain, Sort } from "./browse"
import { settle, type HubFailure, type HubResult } from "./hub-error"
import type definition from "./index"

const SORTS: readonly Sort[] = ["featured", "newest", "downloads", "rating"]

const DOMAINS: readonly (Domain | "all")[] = ["all", "developer", "personal-assistant", "workflow-builder"]

const PAGE_SIZE = 24

// Base64 like every other netmind host in shipped source (the convention @codev/skillhub and @codev/gateway follow).
const HUB_URL = `${atob("aHR0cHM6Ly9uZXRtaW5kLnZpZXR0ZWwudm4=")}/netmindhub`

// What a settled call holds for the view: its value, or why it failed.
const loaded = <T,>(result: HubResult<T> | undefined) => (result?.ok ? result.value : undefined)

const failed = <T,>(result: HubResult<T> | undefined) => (result && !result.ok ? result.failure : undefined)

type View = { kind: "skills" } | { kind: "stacks" } | { kind: "detail"; id: string }

export type HubProps = {
  /** The client of the server the hub calls go to; undefined while it is not connected. */
  client: () => OpenCodeClient | undefined
  /** Search, sort, domain and page of the skills list; kept by the window entry across openings. */
  skills: Browse
  /** Search and page of the stacks list. */
  stacks: Browse
  /** Opens the install dialog for one skill. */
  installSkill: (skill: { id: string; name: string; version?: string }) => void
  /** Opens the install dialog for one Skill Stack. */
  installStack: (stack: SkillStackCard) => void
}

/**
 * Codev v1's Skill Hub pages (`skill-hub.tsx`, `skill-hub-detail.tsx`, `skill-stacks.tsx`) in one dialog: v1 gave them
 * routes, which a plugin cannot add. Everything comes from the server's SkillHub routes, since the hub is closed to
 * browsers, so it works in the web app and against a remote server alike. Hub text renders through Solid interpolation
 * and the app's Markdown only, never as raw HTML.
 */
export default function Hub(props: HubProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [view, setView] = createSignal<View>({ kind: "skills" })
  const [retry, setRetry] = createSignal(0)

  const skills = createLatest(
    () => {
      const client = props.client()

      if (view().kind !== "skills" || !client) return undefined

      return {
        client,
        search: props.skills.search(),
        sort: props.skills.sort(),
        domain: props.skills.domain(),
        page: props.skills.page(),
        retry: retry(),
      }
    },
    (query, signal) =>
      settle(
        query.client.experimental.skillhub.skill
          .list(
            {
              search: query.search || undefined,
              sort: query.sort,
              domain: query.domain,
              page: query.page,
              limit: PAGE_SIZE,
            },
            { signal },
          )
          .then((response) => response.data),
      ),
  )

  const stacks = createLatest(
    () => {
      const client = props.client()

      if (view().kind !== "stacks" || !client) return undefined

      return { client, search: props.stacks.search(), page: props.stacks.page(), retry: retry() }
    },
    (query, signal) =>
      settle(
        query.client.experimental.skillhub.stack
          .list({ search: query.search || undefined, page: query.page, limit: PAGE_SIZE }, { signal })
          .then((response) => response.data),
      ),
  )

  // Keyed by id, so the detail of the skill that was open before never shows while the next one loads.
  const detail = createLatest(
    () => {
      const current = view()
      const client = props.client()

      return current.kind === "detail" && client ? { client, id: current.id, retry: retry() } : undefined
    },
    (query, signal) =>
      settle(
        query.client.experimental.skillhub.skill
          .get({ idOrName: query.id }, { signal })
          .then((response) => response.data),
      ).then((result) => ({ id: query.id, result })),
  )

  const detailId = () => {
    const current = view()

    return current.kind === "detail" ? current.id : undefined
  }

  const shownDetail = () => {
    const latest = detail.latest

    return latest && latest.id === detailId() ? latest.result : undefined
  }

  const tab = (kind: "skills" | "stacks", label: string) => (
    <ui.Button size="small" variant={view().kind === kind ? "contrast" : "ghost"} onClick={() => setView({ kind })}>
      {label}
    </ui.Button>
  )

  const pager = (browse: Browse, total: number, loading: boolean) => (
    <Show when={total > 1}>
      <div class="flex w-full items-center justify-center gap-3">
        <ui.Button disabled={browse.page() <= 1 || loading} onClick={() => browse.setPage(browse.page() - 1)}>
          {ctx.t("skillhub.page.previous")}
        </ui.Button>
        <span class="text-12-regular text-v2-text-text-muted">
          {ctx.t("skillhub.page.label", { page: String(browse.page()), total: String(total) })}
        </span>
        <ui.Button disabled={browse.page() >= total || loading} onClick={() => browse.setPage(browse.page() + 1)}>
          {ctx.t("skillhub.page.next")}
        </ui.Button>
      </div>
    </Show>
  )

  const failure = (failed: HubFailure, showMessage: boolean) => (
    <div class="flex flex-col items-center gap-3 py-16 text-center">
      <span class="text-13-regular text-v2-text-text-muted">
        {ctx.t(failed.code === "network" ? "skillhub.error.network" : "skillhub.error.unknown")}
      </span>
      {/* The server's own words: a real failure is never hidden behind the generic line. */}
      <Show when={showMessage && failed.message}>
        <code class="max-w-[640px] break-words text-12-regular text-v2-text-text-muted">{failed.message}</code>
      </Show>
      <ui.Button onClick={() => setRetry((count) => count + 1)}>{ctx.t("skillhub.error.retry")}</ui.Button>
    </div>
  )

  const loader = () => (
    <div class="flex justify-center py-16">
      <ui.Loader size="large" />
    </div>
  )

  return (
    <ui.Dialog
      title={ctx.t("skillhub.title")}
      size="x-large"
      footer={
        <Switch>
          <Match when={view().kind === "skills" && loaded(skills.latest)}>
            {(result) => pager(props.skills, Number(result().pagination.totalPages), skills.loading)}
          </Match>
          <Match when={view().kind === "stacks" && loaded(stacks.latest)}>
            {(result) => pager(props.stacks, Number(result().pagination.totalPages), stacks.loading)}
          </Match>
        </Switch>
      }
    >
      <div class="flex h-full min-h-0 flex-col gap-4">
        <Show when={view().kind !== "detail"}>
          <div class="flex shrink-0 gap-1">
            {tab("skills", ctx.t("skillhub.tabs.skills"))}
            {tab("stacks", ctx.t("skillhub.tabs.stacks"))}
          </div>
        </Show>
        <Switch>
          <Match when={view().kind === "skills"}>
            <div class="flex shrink-0 flex-wrap items-center gap-2">
              <ui.TextInput
                class="min-w-[240px] flex-1"
                label={ctx.t("skillhub.search.placeholder")}
                placeholder={ctx.t("skillhub.search.placeholder")}
                type="search"
                value={props.skills.input()}
                onInput={(value) => props.skills.setInput(value)}
              />
              <ui.Select
                label={ctx.t("skillhub.title")}
                value={props.skills.sort()}
                onChange={(sort) => props.skills.setSort(sort)}
                options={SORTS.map((sort) => ({ value: sort, label: ctx.t(`skillhub.sort.${sort}`) }))}
              />
            </div>
            <div class="flex shrink-0 flex-wrap gap-1">
              <For each={DOMAINS}>
                {(domain) => (
                  <ui.Button
                    size="small"
                    variant={(props.skills.domain() ?? "all") === domain ? "contrast" : "ghost"}
                    onClick={() => props.skills.setDomain(domain === "all" ? undefined : domain)}
                  >
                    {ctx.t(`skillhub.domain.${domain}`)}
                  </ui.Button>
                )}
              </For>
            </div>
            <Switch>
              <Match when={failed(skills.latest)}>{(error) => failure(error(), true)}</Match>
              <Match when={skills.latest === undefined}>{loader()}</Match>
              <Match when={loaded(skills.latest)}>
                {(result) => (
                  <div class="min-h-0 flex-1 overflow-y-auto pb-4">
                    <Show
                      when={result().items.length > 0}
                      fallback={
                        <p class="py-16 text-center text-13-regular text-v2-text-text-muted">
                          {ctx.t("skillhub.empty")}
                        </p>
                      }
                    >
                      <div
                        class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                        classList={{ "opacity-60": skills.loading }}
                      >
                        <For each={result().items}>
                          {(skill) => (
                            <SkillCard skill={skill} onOpen={() => setView({ kind: "detail", id: skill.id })} />
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                )}
              </Match>
            </Switch>
          </Match>

          <Match when={view().kind === "stacks"}>
            <div class="flex shrink-0 flex-wrap items-end justify-between gap-3">
              <span class="text-13-regular text-v2-text-text-muted">{ctx.t("skillstack.subtitle")}</span>
              <ui.TextInput
                class="min-w-[240px]"
                label={ctx.t("skillstack.search.placeholder")}
                placeholder={ctx.t("skillstack.search.placeholder")}
                type="search"
                value={props.stacks.input()}
                onInput={(value) => props.stacks.setInput(value)}
              />
            </div>
            <Switch>
              <Match when={failed(stacks.latest)}>{(error) => failure(error(), true)}</Match>
              <Match when={stacks.latest === undefined}>{loader()}</Match>
              <Match when={loaded(stacks.latest)}>
                {(result) => (
                  <div class="min-h-0 flex-1 overflow-y-auto pb-4">
                    <Show
                      when={result().items.length > 0}
                      fallback={
                        <p class="py-16 text-center text-13-regular text-v2-text-text-muted">
                          {ctx.t("skillstack.empty")}
                        </p>
                      }
                    >
                      <div class="grid grid-cols-1 gap-3 lg:grid-cols-2" classList={{ "opacity-60": stacks.loading }}>
                        <For each={result().items}>
                          {(stack) => <StackCard stack={stack} onInstall={() => props.installStack(stack)} />}
                        </For>
                      </div>
                    </Show>
                  </div>
                )}
              </Match>
            </Switch>
          </Match>

          <Match when={detailId()}>
            <div>
              <ui.Button variant="ghost" icon="arrow-left" onClick={() => setView({ kind: "skills" })}>
                {ctx.t("skillhub.detail.back")}
              </ui.Button>
            </div>
            <Switch>
              <Match when={failed(shownDetail())}>{(error) => failure(error(), false)}</Match>
              <Match when={shownDetail() === undefined}>{loader()}</Match>
              <Match when={loaded(shownDetail())}>
                {(skill) => (
                  <div class="flex flex-col gap-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div class="flex min-w-0 flex-col gap-1">
                        <div class="flex min-w-0 items-baseline gap-2">
                          <h2 class="truncate text-16-medium text-v2-text-text-strong">
                            {skill().displayName || skill().name}
                          </h2>
                          <Show when={skill().version}>
                            <span class="shrink-0 text-13-regular text-v2-text-text-muted">v{skill().version}</span>
                          </Show>
                        </div>
                        <div class="flex flex-wrap items-center gap-3 text-12-regular text-v2-text-text-muted">
                          <span>{skill().author?.name || skill().author?.username || skill().provider}</span>
                          <span>
                            ★ {stars(skill().stars)} ({String(skill().totalRatings)} {ctx.t("skillhub.detail.ratings")})
                          </span>
                          <span>
                            ↓ {String(skill().downloadCount)} {ctx.t("skillhub.detail.downloads")}
                          </span>
                        </div>
                      </div>
                      <div class="flex shrink-0 items-center gap-2">
                        <ui.Button
                          icon="square-arrow-top-right"
                          onClick={() => ctx.system.openExternal(`${HUB_URL}/skills/${encodeURIComponent(skill().id)}`)}
                        >
                          {ctx.t("skillhub.detail.openInHub")}
                        </ui.Button>
                        <ui.Button
                          variant="contrast"
                          icon="download"
                          onClick={() =>
                            props.installSkill({ id: skill().id, name: skill().name, version: skill().version })
                          }
                        >
                          {ctx.t("skillhub.detail.install")}
                        </ui.Button>
                      </div>
                    </div>
                    <Show
                      when={skill().files.find((file) => /(^|\/)skill\.md$/i.test(file.filePath))}
                      fallback={
                        <p class="py-8 text-center text-13-regular text-v2-text-text-muted">
                          {ctx.t("skillhub.detail.noReadme")}
                        </p>
                      }
                    >
                      {(file) => (
                        <div class="rounded-lg border border-v2-border-border-base px-4 py-3">
                          <ui.Markdown text={file().content} />
                        </div>
                      )}
                    </Show>
                  </div>
                )}
              </Match>
            </Switch>
          </Match>
        </Switch>
      </div>
    </ui.Dialog>
  )
}

// Effect's Schema.Number also admits "NaN" and "Infinity" strings, so the generated counts are not plain numbers; the
// server sends numbers.
const stars = (value: SkillHubCard["stars"]) => (Number(value) ? Number(value).toFixed(1) : "–")

/** v1's skill-card.tsx: one hub result. */
function SkillCard(props: { skill: SkillHubCard; onOpen: () => void }) {
  const ctx = usePlugin<typeof definition>()

  return (
    <button
      type="button"
      class="flex min-w-0 flex-col gap-1.5 rounded-lg border border-v2-border-border-base bg-v2-background-bg-base p-4 text-left hover:bg-v2-overlay-simple-overlay-hover"
      onClick={() => props.onOpen()}
    >
      <div class="flex min-w-0 items-baseline gap-2">
        <span class="truncate text-14-medium text-v2-text-text-strong">{props.skill.name}</span>
        <Show when={props.skill.version}>
          <span class="shrink-0 text-12-regular text-v2-text-text-muted">v{props.skill.version}</span>
        </Show>
      </div>
      <span class="line-clamp-2 min-h-[2.4em] text-13-regular text-v2-text-text-muted">{props.skill.description}</span>
      <div class="flex min-w-0 items-center gap-3 text-12-regular text-v2-text-text-muted">
        <span class="truncate">{props.skill.author?.name || props.skill.author?.username || props.skill.provider}</span>
        <span class="shrink-0" title={ctx.t("skillhub.detail.ratings")}>
          ★ {stars(props.skill.stars)}
        </span>
        <span class="shrink-0" title={ctx.t("skillhub.detail.downloads")}>
          ↓ {String(props.skill.downloadCount)}
        </span>
      </div>
    </button>
  )
}

/** v1's stack-card.tsx: one Skill Stack. */
function StackCard(props: { stack: SkillStackCard; onInstall: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const owner = () =>
    [props.stack.owner.firstName, props.stack.owner.lastName].filter(Boolean).join(" ") ||
    props.stack.owner.username ||
    ""

  return (
    <div class="flex min-w-0 flex-col gap-2 rounded-lg border border-v2-border-border-base bg-v2-background-bg-base p-4">
      <div class="flex min-w-0 items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-1">
          <span class="truncate text-14-medium text-v2-text-text-strong">{props.stack.name}</span>
          <div class="flex min-w-0 items-center gap-3 text-12-regular text-v2-text-text-muted">
            <Show when={owner()}>
              <span class="truncate">{owner()}</span>
            </Show>
            <span class="shrink-0">{ctx.t("skillstack.card.skills", { count: String(props.stack.skillCount) })}</span>
            <span class="shrink-0">{ctx.t("skillstack.card.members", { count: String(props.stack.memberCount) })}</span>
          </div>
        </div>
        <ui.Button variant="contrast" icon="download" onClick={() => props.onInstall()}>
          {ctx.t("skillstack.card.install")}
        </ui.Button>
      </div>
      <Show when={props.stack.description}>
        <span class="line-clamp-2 text-13-regular text-v2-text-text-muted">{props.stack.description}</span>
      </Show>
      <Show when={props.stack.skills.length > 0}>
        <div class="flex flex-wrap gap-1.5">
          <For each={props.stack.skills}>
            {(skill) => (
              <code class="rounded border border-v2-border-border-base px-1.5 py-0.5 text-12-regular text-v2-text-text-muted">
                {skill.name}
              </code>
            )}
          </For>
          <Show when={props.stack.previewTruncated}>
            <span class="px-1.5 py-0.5 text-12-regular text-v2-text-text-muted">
              {ctx.t("skillstack.card.more", {
                count: String(Number(props.stack.skillCount) - props.stack.skills.length),
              })}
            </span>
          </Show>
        </div>
      </Show>
    </div>
  )
}
