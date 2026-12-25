export function textFragment(raw, text) {
  if (!text.trim()) return raw
  const url = new URL(raw)
  const anchor = url.hash.slice(1).split(':~:')[0]
  const encode = (part) => encodeURIComponent(part.toWellFormed()).replace(/-/g, '%2D')
  const blocks = text
    .trim()
    .split(/[\r\n]+/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
  const quote = blocks.join(' ')
  // A range can cross block boundaries. Cap endpoints even without word separators.
  const edge = (line, end) => {
    const words = line.split(' ')
    const part = end ? words.slice(-6) : words.slice(0, 6)
    const chars = Array.from(part.join(' '))
    return encode((end ? chars.slice(-48) : chars.slice(0, 48)).join(''))
  }
  const directive =
    blocks.length > 1 || quote.length > 250
      ? edge(blocks[0], false) + ',' + edge(blocks.at(-1), true)
      : encode(quote)
  url.hash = anchor + ':~:text=' + directive
  return url.href
}
