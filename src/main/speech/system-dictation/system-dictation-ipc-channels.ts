export const SYSTEM_DICTATION_IPC_CHANNELS = [
  'systemDictation:getShortcutStatus',
  'systemDictation:captureController',
  'systemDictation:cancelControllerCapture',
  'systemDictation:getHistory',
  'systemDictation:forgetHistory',
  'systemDictation:attach',
  'systemDictation:type',
  'systemDictation:present',
  'systemDictation:notice',
  'dictationOverlay:getState',
  'dictationOverlay:act',
  'dictationOverlay:fit',
  'dictationOverlay:drag',
  'dictationOverlay:endDrag',
  'dictationOverlay:openMenu'
] as const
export type SystemDictationIpcChannel = (typeof SYSTEM_DICTATION_IPC_CHANNELS)[number]
