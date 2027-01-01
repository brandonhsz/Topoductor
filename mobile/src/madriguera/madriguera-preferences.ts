import { createStoredPreference } from '../storage/create-stored-preference'

/** Home's two faces: the coding tool, or Madriguera, the personal assistant. */
export type HomeMode = 'code' | 'madriguera'

export const { useValue: useHomeMode, setValue: setHomeMode } = createStoredPreference<HomeMode>({
  key: 'topo:homeMode',
  initial: 'code',
  decode: (raw) => (raw === 'madriguera' ? 'madriguera' : 'code'),
  encode: String,
  saveFailedMessage: 'Home mode could not be saved'
})

/** The assistant's row key when more than one computer runs one; empty picks the first. */
export const { useValue: useMadrigueraBotKey, setValue: setMadrigueraBotKey } =
  createStoredPreference<string>({
    key: 'topo:madrigueraBotKey',
    initial: '',
    decode: (raw) => raw ?? '',
    encode: String,
    saveFailedMessage: 'Madriguera computer could not be saved'
  })
