export const SYSTEM_DICTATION_IPC_CHANNELS = [
  'systemDictation:getShortcutStatus',
  'systemDictation:type',
  'systemDictation:present',
  'systemDictation:notice',
  'dictationOverlay:getState',
  'dictationOverlay:act'
] as const
export type SystemDictationIpcChannel = (typeof SYSTEM_DICTATION_IPC_CHANNELS)[number]
