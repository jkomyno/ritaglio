import { asRecord } from '../internal/record'

interface Reply {
  id: string
  status: Record<string, unknown>
}

/** Return only descendants reachable through an uninterrupted chain of self-replies. */
export function selfReplies(root: Record<string, unknown>, candidates: unknown): Reply[] {
  const author = asRecord(root.author)?.id
  const rootId = root.id

  if (!Array.isArray(candidates) || typeof author !== 'string' || !author || typeof rootId !== 'string') {
    return []
  }

  const byParent = new Map<string, Reply[]>()

  for (const candidate of candidates) {
    const status = asRecord(candidate)
    const parent = asRecord(status?.replying_to)?.status
    const id = status?.id

    if (
      !status ||
      typeof id !== 'string' ||
      !/^\d+$/.test(id) ||
      asRecord(status.author)?.id !== author ||
      typeof parent !== 'string'
    ) {
      continue
    }

    const children = byParent.get(parent) ?? []

    children.push({ id, status })
    byParent.set(parent, children)
  }

  // Snowflakes order siblings by time. Comparing decimal strings preserves their precision.
  for (const children of byParent.values()) {
    children.sort((a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id))
  }

  const pending = [...(byParent.get(rootId) ?? [])]
  const seen = new Set([rootId])
  const replies: Reply[] = []

  while (pending.length) {
    const next = pending.pop()

    if (!next || seen.has(next.id)) {
      continue
    }

    seen.add(next.id)
    replies.push(next)

    for (const child of byParent.get(next.id) ?? []) {
      pending.push(child)
    }
  }

  return replies
}
