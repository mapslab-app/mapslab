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

/**
 * Gives the memory of arrays back at once. Browsers collect large buffers late, and on a phone the page is gone by then.
 * The arrays are empty afterwards. Older browsers without `transfer` collect them as usual.
 */
export function release(...arrays: (ArrayBufferView | null | undefined)[]) {
  // Several arrays can share one buffer, which can only be given back once.
  for (const buffer of new Set(arrays.map((array) => array?.buffer))) {
    (buffer as { transfer?(length: number): ArrayBuffer } | undefined)?.transfer?.(0)
  }
}
