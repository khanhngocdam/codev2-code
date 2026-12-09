import { Contract } from "@opencode/plugin/gui"

/** Opens the Skill Hub. The Codev account footer of the sidebar lists it above Settings, as Codev v1 did. */
export interface SkillHub {
  /** Opens the Skill Hub dialog on its skills. */
  open(): void
}

export const SkillHub = Contract.define<SkillHub, "codev-skillhub">("codev-skillhub")
