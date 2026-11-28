export async function readBoundedText(
  body: ReadableStream<Uint8Array>,
  limit: number,
  overflow: () => Error,
): Promise<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const parts: string[] = []

  let size = 0

  try {
    while (true) {
      // eslint-disable-next-line no-await-in-loop -- Stream chunks arrive in order.
      const chunk = await reader.read()

      if (chunk.done) {
        break
      }

      size += chunk.value.byteLength

      if (size > limit) {
        // eslint-disable-next-line no-await-in-loop -- Release the transport on overflow.
        await reader.cancel()
        throw overflow()
      }

      parts.push(decoder.decode(chunk.value, { stream: true }))
    }
  } finally {
    reader.releaseLock()
  }

  parts.push(decoder.decode())
  return parts.join('')
}
