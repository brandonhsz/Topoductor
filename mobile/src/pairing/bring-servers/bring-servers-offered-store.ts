import AsyncStorage from '@react-native-async-storage/async-storage'

// Per desktop, the servers already offered after pairing it, so a re-pair asks only about new ones.
const KEY_PREFIX = 'topo.pairBringsServers.offered.'
const MAX_KEPT = 64

export async function loadOfferedServers(desktopHostId: string): Promise<ReadonlySet<string>> {
  try {
    const raw = await AsyncStorage.getItem(KEY_PREFIX + desktopHostId)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []
    )
  } catch {
    return new Set()
  }
}

export async function rememberOfferedServers(
  desktopHostId: string,
  keys: readonly string[]
): Promise<void> {
  try {
    const kept = [...(await loadOfferedServers(desktopHostId)), ...keys]
    await AsyncStorage.setItem(
      KEY_PREFIX + desktopHostId,
      JSON.stringify([...new Set(kept)].slice(-MAX_KEPT))
    )
  } catch {
    // Losing it only means the offer may show once more.
  }
}
