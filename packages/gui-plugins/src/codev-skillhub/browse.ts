import { createSignal, onCleanup } from "solid-js"
import type { ExperimentalSkillhubSkillListInput } from "@opencode/client/promise"

export type Sort = NonNullable<ExperimentalSkillhubSkillListInput["sort"]>

export type Domain = NonNullable<ExperimentalSkillhubSkillListInput["domain"]>

// How long typing settles before the search it drives runs, so a burst of keystrokes costs one request.
const DEBOUNCE_MS = 300

/**
 * v1's browse model: search, sort, domain and page of one hub list. Created once per plugin instance, so they survive
 * a detour into a skill's detail and closing the dialog, as v1's module-level model survived its routes.
 */
export function createBrowse() {
  const [input, setInputValue] = createSignal("")
  const [search, setSearch] = createSignal("")
  const [sort, setSortValue] = createSignal<Sort>("featured")
  const [domain, setDomainValue] = createSignal<Domain | undefined>()
  const [page, setPage] = createSignal(1)
  const timer = { current: setTimeout(() => undefined, 0) }

  onCleanup(() => clearTimeout(timer.current))

  return {
    input,
    search,
    sort,
    domain,
    page,
    setPage,
    // The field updates at once; the query it drives settles after the debounce. Any filter change goes back to page
    // 1, since a page number only means something within one query.
    setInput(value: string) {
      setInputValue(value)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setSearch(value.trim())
        setPage(1)
      }, DEBOUNCE_MS)
    },
    setSort(value: Sort) {
      setSortValue(value)
      setPage(1)
    },
    setDomain(value: Domain | undefined) {
      setDomainValue(value)
      setPage(1)
    },
  }
}

export type Browse = ReturnType<typeof createBrowse>
