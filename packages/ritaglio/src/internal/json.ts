import { asRecord } from './record'

/**
 * Names whose value is keyed by data rather than by property names, such as dtype labels or split names. The keys of
 * such a value keep their spelling; the objects below it are still converted.
 */
export type KeyedMaps = ReadonlySet<string>

export interface CamelCaseOptions {
  /** Camel-cased property names whose value is a map keyed by data. */
  readonly maps?: KeyedMaps
  /** Camel-cased property names whose value is a foreign document returned to callers verbatim. */
  readonly documents?: ReadonlySet<string>
}

const MAX_CACHED_KEYS = 4096
const converted = new Map<string, string>()

/**
 * Parses provider JSON and renames every object key to camelCase. This is the only place `src/` parses JSON, so
 * code after the parse reads `fullName`, never `full_name`. See {@link camelCaseKeys} for the conversion rules.
 *
 * @throws {SyntaxError} For malformed JSON. `runExtraction` reports it as `invalid_document`.
 */
export function parseJson(text: string, options?: CamelCaseOptions): unknown {
  return camelCaseKeys(JSON.parse(text), options)
}

/**
 * Parses a foreign document whose keys belong to its author, such as a model's `config.json`. Returned verbatim; read
 * it through {@link camelCaseKeys}.
 *
 * @throws {SyntaxError} For malformed JSON.
 */
export function parseForeignJson(text: string): unknown {
  return JSON.parse(text)
}

/**
 * Renames object keys to camelCase at every depth: `full_name` and `full-name` become `fullName`. Leading and
 * trailing separators stay (`_meta`), and letter case is otherwise untouched. When two keys map to the same name, the
 * later one wins.
 *
 * The conversion is copy-on-write. It never mutates its input, and it returns the original object or array when
 * nothing below it changes, so a camelCase payload costs one walk and no allocations. Converted names are memoized.
 */
export function camelCaseKeys(value: unknown, options: CamelCaseOptions = {}): unknown {
  return convert(value, false, options)
}

function convert(value: unknown, keepKeys: boolean, options: CamelCaseOptions): unknown {
  if (Array.isArray(value)) {
    return convertArray(value, options)
  }

  const record = asRecord(value)

  if (!record) {
    return value
  }

  const keys = Object.keys(record)

  let copy: Record<string, unknown> | undefined

  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]
    const child = record[key]
    const name = keepKeys ? key : camelKey(key)
    const next = options.documents?.has(name) ? child : convert(child, options.maps?.has(name) === true, options)

    if (copy === undefined && (name !== key || next !== child)) {
      copy = {}

      for (let previous = 0; previous < index; previous++) {
        assign(copy, keys[previous], record[keys[previous]])
      }
    }

    if (copy !== undefined) {
      assign(copy, name, next)
    }
  }

  return copy ?? record
}

function convertArray(values: unknown[], options: CamelCaseOptions): unknown[] {
  let copy: unknown[] | undefined

  for (let index = 0; index < values.length; index++) {
    const item = values[index]
    const next = convert(item, false, options)

    if (next !== item) {
      copy ??= values.slice()
      copy[index] = next
    }
  }

  return copy ?? values
}

function assign(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') {
    // A JSON key, not a prototype: define it as data so the copy keeps Object.prototype.
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  } else {
    target[key] = value
  }
}

function camelKey(key: string): string {
  if (!key.includes('_') && !key.includes('-')) {
    return key
  }

  let name = converted.get(key)

  if (name === undefined) {
    name = toCamelCase(key)

    // Keys come from untrusted payloads; bound the memo so a hostile document cannot grow it without limit.
    if (converted.size >= MAX_CACHED_KEYS) {
      converted.clear()
    }

    converted.set(key, name)
  }

  return name
}

function isSeparator(character: string): boolean {
  return character === '_' || character === '-'
}

function toCamelCase(key: string): string {
  let start = 0
  let end = key.length

  while (start < end && isSeparator(key[start])) {
    start++
  }

  while (end > start && isSeparator(key[end - 1])) {
    end--
  }

  let name = key.slice(0, start)
  let upper = false

  for (let index = start; index < end; index++) {
    const character = key[index]

    if (isSeparator(character)) {
      upper = true
    } else {
      name += upper ? character.toUpperCase() : character
      upper = false
    }
  }

  return name + key.slice(end)
}
