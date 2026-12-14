// Windows editors often save a BOM, which JSON.parse otherwise reports as a syntax error.
export function parseJsonWithoutByteOrderMark(content: string): unknown {
  return JSON.parse(content.charCodeAt(0) === 0xfeff ? content.slice(1) : content)
}
