import { rebrand } from "@codev/brand"

// Fork-only (DIVERGENCES.md): the web UI shows "Codev Code 2.0" and `codev2 <command>` in every locale without
// editing the upstream dictionaries.
export function brandDictionary<Dictionary extends Record<string, string>>(dictionary: Dictionary) {
  // SAFETY: brand maps each string value to a string, so the keys and value types are unchanged.
  return Object.fromEntries(Object.entries(dictionary).map(([key, value]) => [key, brand(key, value)])) as Dictionary
}

function brand(key: string, value: string) {
  // Upstream attribution stays verbatim.
  if (key === "settings.about.trademark") return value
  // The error page's report button opens the fork's GitHub issues (v1 parity); "Discord" is a proper noun in every locale.
  if (key === "error.page.report.discord") return value.replace("Discord", "GitHub")
  // OpenCode's free hosted models are not the fork's to claim; v1 neutralized the English title the same way.
  if (value === "Free models provided by OpenCode") return "Free models included"
  return /opencode/i.test(value) ? rebrand(value) : value
}
