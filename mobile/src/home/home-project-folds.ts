import AsyncStorage from '@react-native-async-storage/async-storage'

// The phone's own folds: Activity merges computers, so no one desktop's collapsed groups apply.
const HOME_PROJECT_FOLDS_KEY = 'topo:homeProjectFolds'

/** The Activity project sections the user opened (true) or folded (false), by section key. */
export type HomeProjectFolds = Readonly<Record<string, boolean>>

export const NO_HOME_PROJECT_FOLDS: HomeProjectFolds = {}

export async function loadHomeProjectFolds(): Promise<HomeProjectFolds> {
  try {
    const raw = await AsyncStorage.getItem(HOME_PROJECT_FOLDS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter(
            (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
          )
        )
      : NO_HOME_PROJECT_FOLDS
  } catch {
    return NO_HOME_PROJECT_FOLDS
  }
}

export async function saveHomeProjectFolds(folds: HomeProjectFolds): Promise<void> {
  await AsyncStorage.setItem(HOME_PROJECT_FOLDS_KEY, JSON.stringify(folds))
}

/** The sections above already list what is live, so several projects start folded; a lone one starts open. */
export function isHomeProjectOpen(
  folds: HomeProjectFolds,
  key: string,
  projectCount: number
): boolean {
  return Object.hasOwn(folds, key) ? folds[key] : projectCount === 1
}
