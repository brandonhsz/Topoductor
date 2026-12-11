import AsyncStorage from '@react-native-async-storage/async-storage'

// The phone's own folds: Activity merges computers, so no one desktop's collapsed groups apply.
const HOME_PROJECT_FOLDS_KEY = 'topo:homeCollapsedProjects'

export const NO_HOME_PROJECT_FOLDS: readonly string[] = []

/** The Activity project sections the user folded, by section key. */
export async function loadHomeProjectFolds(): Promise<readonly string[]> {
  try {
    const raw = await AsyncStorage.getItem(HOME_PROJECT_FOLDS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === 'string')
      : NO_HOME_PROJECT_FOLDS
  } catch {
    return NO_HOME_PROJECT_FOLDS
  }
}

export async function saveHomeProjectFolds(keys: readonly string[]): Promise<void> {
  await AsyncStorage.setItem(HOME_PROJECT_FOLDS_KEY, JSON.stringify(keys))
}

export function toggleHomeProjectFold(keys: readonly string[], key: string): readonly string[] {
  return keys.includes(key) ? keys.filter((folded) => folded !== key) : [...keys, key]
}
