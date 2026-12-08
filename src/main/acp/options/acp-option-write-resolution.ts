import { acpListedModels, acpSelectChoices } from './acp-select-choices'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { SessionConfigOption, SessionModelState } from '../generated/acp-protocol.generated'

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>

type VariantDialect = Pick<AcpDialect, 'modelVariantFamilies' | 'invalidOptionValue'>

type AcpModelSelects = { model: SelectOption | null; effort: SelectOption | null }

export type AcpOptionWrite =
  | { method: 'config'; configId: string; value: string }
  | { method: 'model'; modelId: string }

function modelWrite(
  option: SelectOption | null,
  state: SessionModelState | null,
  model: string
): AcpOptionWrite | null {
  if (option) {
    return { method: 'config', configId: option.id, value: model }
  }
  return state ? { method: 'model', modelId: model } : null
}

/** A model or effort write; a family listing only per-effort variants takes both as a model id. */
export function acpOptionWrite(
  dialect: VariantDialect,
  selects: AcpModelSelects,
  state: SessionModelState | null,
  key: string,
  value: string
): AcpOptionWrite | null {
  if (key === 'model') {
    const variant = acpVariantModelId(dialect, selects.model, state, value, undefined)
    return modelWrite(selects.model, state, variant ?? value)
  }
  if (key !== 'effort') {
    return null
  }
  if (selects.effort) {
    return { method: 'config', configId: selects.effort.id, value }
  }
  const currentModel = acpCurrentModelAndEffort(dialect, selects, state).model
  const variant =
    currentModel && acpVariantModelId(dialect, selects.model, state, currentModel, value)
  return variant ? modelWrite(selects.model, state, variant) : null
}

function rawCurrentModel(
  modelOption: SelectOption | null,
  state: SessionModelState | null
): string | undefined {
  return (modelOption?.currentValue ?? state?.currentModelId) || undefined
}

/** The running model and effort; a flat per-effort variant id reads as its family row and level. */
export function acpCurrentModelAndEffort(
  dialect: VariantDialect,
  { model: modelOption, effort: effortOption }: AcpModelSelects,
  state: SessionModelState | null
): { model: string | undefined; effort: string | undefined } {
  const raw = rawCurrentModel(modelOption, state)
  const valid = raw && !dialect.invalidOptionValue?.('model', raw) ? raw : undefined
  const split =
    valid && dialect.modelVariantFamilies
      ? dialect.modelVariantFamilies.splitCurrent(valid, acpListedModels(modelOption, state))
      : null
  return { model: split?.model ?? valid, effort: effortOption?.currentValue ?? split?.effort }
}

/** The variant id a family write sends (and keeps its running effort); null when none applies. */
export function acpVariantModelId(
  dialect: VariantDialect,
  modelOption: SelectOption | null,
  state: SessionModelState | null,
  family: string,
  effort: string | undefined
): string | null {
  const families = dialect.modelVariantFamilies
  if (!families) {
    return null
  }
  const rawModels = acpListedModels(modelOption, state)
  return families.resolveModelId(family, effort, rawModels, rawCurrentModel(modelOption, state))
}

/** The efforts a family offers only as per-effort variants of the model select. */
export function acpVariantEfforts(
  dialect: VariantDialect,
  modelOption: SelectOption | null,
  state: SessionModelState | null,
  family: string | undefined
): string[] {
  const families = dialect.modelVariantFamilies
  if (!families || !family) {
    return []
  }
  const efforts = families.efforts(family, acpListedModels(modelOption, state))
  return efforts?.efforts.map(({ value }) => value) ?? []
}

/** Concrete model id this session runs, resolving a family+effort pair against offered models. */
export function acpConcreteModelId(
  model: string | undefined,
  effort: string | undefined,
  state: SessionModelState | null,
  dialect?: Pick<AcpDialect, 'modelVariantFamilies'>,
  configOptions?: readonly SessionConfigOption[]
): string | undefined {
  if (!model || !effort) {
    return model
  }
  const available = state?.availableModels
  const hasAvailable = Boolean(available && available.length > 0)
  const listed = configOptions?.find((entry) => entry.category === 'model' || entry.id === 'model')
  const modelOption = listed?.type === 'select' ? listed : null
  const configIds = modelOption ? acpSelectChoices(modelOption).map((choice) => choice.value) : []
  if (!hasAvailable && configIds.length === 0) {
    return model
  }
  const colonVariant = `${model}:${effort}`
  if (
    dialect?.modelVariantFamilies &&
    ((hasAvailable && available!.some((entry) => entry.modelId === colonVariant)) ||
      configIds.includes(colonVariant))
  ) {
    return colonVariant
  }
  // Keep legacy `availableModels` authoritative for hyphen variants when both are present.
  const hyphenPool = hasAvailable ? available!.map((entry) => entry.modelId) : configIds
  if (!hyphenPool.includes(model)) {
    const hyphenVariant = `${model}-${effort}`
    if (hyphenPool.includes(hyphenVariant)) {
      return hyphenVariant
    }
  }
  return model
}
