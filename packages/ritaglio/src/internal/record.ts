function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

/** `value` without its fields that are `undefined`, so a result serializes the same as it reads. */
export function compact<Value extends object>(value: Value): Value {
  // The entries are `value`'s own, less those whose value is `undefined`, which every optional field allows.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as Value
}
