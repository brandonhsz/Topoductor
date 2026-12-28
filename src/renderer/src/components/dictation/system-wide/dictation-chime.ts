const NOTE_SECONDS = 0.09
const PEAK_GAIN = 0.06

// Rising as it starts listening, falling as it stops.
const NOTES_HZ = { start: [587, 880], end: [880, 587] } as const

/** A quiet two-note cue, for a user looking at another app. */
export function playDictationChime(cue: keyof typeof NOTES_HZ): void {
  const audio = new AudioContext()
  const notes = NOTES_HZ[cue]
  for (const [index, frequency] of notes.entries()) {
    const at = audio.currentTime + index * NOTE_SECONDS
    const tone = new OscillatorNode(audio, { frequency })
    const volume = new GainNode(audio, { gain: 0 })
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(PEAK_GAIN, at + 0.01)
    volume.gain.linearRampToValueAtTime(0, at + NOTE_SECONDS)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + NOTE_SECONDS)
    if (index === notes.length - 1) {
      tone.addEventListener('ended', () => void audio.close())
    }
  }
}
