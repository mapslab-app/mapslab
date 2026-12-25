/** Every buffer in a message. Handed over instead of copied, a large model does not take its memory twice. */
export function buffersIn(message: unknown): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>()
  const visit = (value: unknown) => {
    if (ArrayBuffer.isView(value)) {
      if (value.buffer instanceof ArrayBuffer) found.add(value.buffer)
    } else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(message)
  return [...found]
}
