import { expect, test } from "bun:test"
import { brandDictionary } from "./codev-brand"
import { DESKTOP_NATIVE_LOCALES } from "./desktop-native"
import en from "./en"
import { dict } from "@opencode/ui/i18n/en"

test("no locale shows the upstream product name outside real OpenCode services and the trademark notice", async () => {
  const modules = await Promise.all(
    DESKTOP_NATIVE_LOCALES.flatMap((locale) => [import(`./${locale}`), import(`../../../../ui/src/i18n/${locale}`)]),
  )

  const leftovers = modules.flatMap((module) =>
    Object.entries(brandDictionary(module.dict)).filter(
      ([key, value]) =>
        key !== "settings.about.trademark" &&
        /\bOpenCode\b/.test(String(value).replace(/OpenCode (?:Zen|Go|Console|Free|Web Search)\b/g, "")),
    ),
  )

  expect(leftovers).toEqual([])
})

test("command hints name codev2, v1 copy decisions apply and the trademark notice stays verbatim", () => {
  const branded = brandDictionary({ ...en, ...dict })

  expect(branded["server.connect.link.expired"]).toContain("Run codev2 pair")
  expect(branded["server.connect.password.hint"]).toContain("codev2 service get password")
  expect(branded["usage.section.go"]).toBe("OpenCode Go")
  expect(branded["error.page.report.discord"]).toBe("on GitHub")
  expect(branded["dialog.model.unpaid.freeModels.title"]).toBe("Free models included")
  expect(branded["settings.about.trademark"]).toBe(en["settings.about.trademark"])
})
