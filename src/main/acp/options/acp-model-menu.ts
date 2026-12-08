import { acpListedModels, acpSelectChoices } from './acp-select-choices'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type {
  AgentSessionModelOption,
  AgentSessionOptionChoice
} from '../../../shared/agent-session/agent-session-wire'
import type {
  ModelInfo,
  SessionConfigOption,
  SessionModelState
} from '../generated/acp-protocol.generated'
export { acpConcreteModelId } from './acp-option-write-resolution'

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>

/** Native choices never establish an unobserved model's capability or configured default. */
export function acpModelMenuModels(input: {
  dialect: Pick<
    AcpDialect,
    'modelEfforts' | 'familyEfforts' | 'clampsUnlistedEffort' | 'modelVariantFamilies'
  >
  modelOption: SelectOption | null
  effortOption: SelectOption | null
  state: SessionModelState | null
  currentModel: string | undefined
}): AgentSessionModelOption[] {
  const { dialect, modelOption, effortOption, state, currentModel } = input
  const sessionEfforts: AgentSessionOptionChoice[] = effortOption
    ? acpSelectChoices(effortOption).map((choice) => ({
        value: choice.value,
        label: choice.name,
        ...(choice.description ? { description: choice.description } : {})
      }))
    : []
  const rawModels = acpListedModels(modelOption, state)
  const families = dialect.modelVariantFamilies
  const listed = families ? families.collapseChoices(rawModels) : rawModels
  const availableModels = state?.availableModels ?? []
  const availableById = new Map<string, ModelInfo>()
  for (const entry of availableModels) {
    if (!availableById.has(entry.modelId)) {
      availableById.set(entry.modelId, entry)
    }
  }
  const variantEffortsByFamily = families?.effortsByFamily?.(rawModels)
  const familyEffortsById =
    availableModels.length > 0 ? dialect.familyEfforts?.(availableModels) : undefined
  return listed.map((model) => {
    const info = availableById.get(model.id)
    const variantEfforts = variantEffortsByFamily
      ? variantEffortsByFamily.get(model.id)
      : families?.efforts(model.id, rawModels)
    // The running model's live menu outranks variants advertised for its family.
    const advertised =
      (info ? dialect.modelEfforts?.(info) : undefined) ??
      (model.id === currentModel && sessionEfforts.length > 0
        ? undefined
        : (variantEfforts ??
          (model.id === currentModel ? undefined : familyEffortsById?.get(model.id))))
    // A current-session menu supplies no negative evidence about an unobserved model.
    const sessionMenu =
      model.id === currentModel
        ? { efforts: sessionEfforts }
        : (modelOption || effortOption) && !advertised
          ? {
              efforts: dialect.clampsUnlistedEffort ? sessionEfforts : [],
              effortsKnown: false as const
            }
          : { efforts: [] }
    return {
      ...model,
      isDefault: false,
      // Fall back to the running session's menu when the advertised menu is empty.
      ...(advertised && (advertised.efforts.length > 0 || model.id !== currentModel)
        ? advertised
        : sessionMenu),
      ...(advertised?.declaredDefaultEffort !== undefined
        ? { declaredDefaultEffort: advertised.declaredDefaultEffort }
        : {})
    }
  })
}
