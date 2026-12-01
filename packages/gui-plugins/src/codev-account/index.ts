import { Plugin } from "@opencode/plugin/gui"
import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import en from "./i18n/en"

// Codev fork: CoDev SSO sign-in and sign-out, and the hold on every window once the SSO session behind the gateway key
// has expired. Desktop only: signing in needs main's access to the shared auth file.
export default Plugin.define({
  i18n: builtinCatalog({ en, vi: () => import("./i18n/vi") }),
})
