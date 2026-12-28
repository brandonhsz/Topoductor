/** Lowercase without accents, one UTF-16 unit of output per kept unit, so matches map back to the original. */
export function foldDictationText(text: string): { folded: string; origin: number[] } {
  let folded = ''
  const origin: number[] = []
  let index = 0
  for (const char of text) {
    const plain = char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    folded += plain
    for (let unit = 0; unit < plain.length; unit += 1) {
      origin.push(index)
    }
    index += char.length
  }
  origin.push(index)
  return { folded, origin }
}
