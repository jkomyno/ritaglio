import { asRecord } from './record'

/** One reason a value did not parse, in the Standard Schema v1 shape. */
export interface ParseIssue {
  readonly message: string
  readonly path?: readonly PropertyKey[] | undefined
}

export type ParseResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly value?: undefined; readonly issues: readonly ParseIssue[] }

/**
 * A parser for provider JSON. It follows Standard Schema v1, so a caller's schema from Zod, Valibot or ArkType and a
 * Ritaglio schema are interchangeable wherever a document is parsed. Unlike a caller's, `validate` is synchronous.
 */
export interface Schema<Output> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: 'ritaglio'
    readonly validate: (value: unknown) => ParseResult<Output>
    /** Type-only, as Standard Schema v1 defines it. Never present at runtime. */
    readonly types?: { readonly input: unknown; readonly output: Output } | undefined
  }
}

/** The type a schema parses to. */
export type Infer<S> = S extends Schema<infer Parsed> ? Parsed : never

function schema<Parsed>(validate: (value: unknown) => ParseResult<Parsed>): Schema<Parsed> {
  return { '~standard': { version: 1, vendor: 'ritaglio', validate } }
}

function fail(message: string): { readonly value?: undefined; readonly issues: readonly ParseIssue[] } {
  return { issues: [{ message }] }
}

/**
 * Parses `value` once, at the boundary. A caller that gets `value` reads typed fields and guards nothing.
 *
 * @example
 * const result = parse(object({ title: string, createdUtc: withDefault(unixSecondsToIso, undefined) }), payload)
 *
 * if (result.issues) throw new RedditError('invalidDocument', 'Invalid Reddit submission.')
 */
export function parse<Parsed>(parser: Schema<Parsed>, value: unknown): ParseResult<Parsed> {
  return parser['~standard'].validate(value)
}

export const string: Schema<string> = schema((value) =>
  typeof value === 'string' ? { value } : fail('Expected a string.'),
)

/** A finite number. JSON has no other kind. */
export const number: Schema<number> = schema((value) =>
  typeof value === 'number' && Number.isFinite(value) ? { value } : fail('Expected a number.'),
)

export const boolean: Schema<boolean> = schema((value) =>
  typeof value === 'boolean' ? { value } : fail('Expected a boolean.'),
)

/** Accepts anything, for a field read only for whether it is set. */
export const unknown: Schema<unknown> = schema((value) => ({ value }))

/** Exactly `expected`. */
export function literal<const Expected extends string | number | boolean>(expected: Expected): Schema<Expected> {
  return schema((value) =>
    value === expected ? { value: expected } : fail('Expected ' + JSON.stringify(expected) + '.'),
  )
}

/** Defers looking up a schema so an item can contain more items of its own type. */
export function lazy<Parsed>(get: () => Schema<Parsed>): Schema<Parsed> {
  return schema((value) => parse(get(), value))
}

/** An array whose every item parses with `item`. A failing item fails the array. */
export function array<Parsed>(item: Schema<Parsed>): Schema<Parsed[]> {
  return schema((value) => {
    if (!Array.isArray(value)) {
      return fail('Expected an array.')
    }

    const issues: ParseIssue[] = []
    const parsed: Parsed[] = []

    for (const [index, entry] of value.entries()) {
      const result = item['~standard'].validate(entry)

      if (result.issues) {
        issues.push(...result.issues.map(({ message, path = [] }) => ({ message, path: [index, ...path] })))
      } else {
        parsed.push(result.value)
      }
    }

    return issues.length > 0 ? { issues } : { value: parsed }
  })
}

/**
 * A plain object with the listed fields. Other fields are dropped. A field that is absent is parsed as `undefined`, so
 * it fails unless its schema allows that, as {@link withDefault} does.
 */
export function object<Shape extends Record<string, Schema<unknown>>>(
  shape: Shape,
): Schema<{ [Key in keyof Shape]: Infer<Shape[Key]> }> {
  return schema((value) => {
    const record = asRecord(value)

    if (!record) {
      return fail('Expected an object.')
    }

    const issues: ParseIssue[] = []
    const parsed: Record<string, unknown> = {}

    for (const [key, field] of Object.entries(shape)) {
      const result = field['~standard'].validate(Object.hasOwn(record, key) ? record[key] : undefined)

      if (result.issues) {
        issues.push(...result.issues.map(({ message, path = [] }) => ({ message, path: [key, ...path] })))
      } else {
        parsed[key] = result.value
      }
    }

    // Every key of `shape` parsed with its own schema, which a mapped type cannot express for a runtime loop.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    return issues.length > 0 ? { issues } : { value: parsed as { [Key in keyof Shape]: Infer<Shape[Key]> } }
  })
}

/** The entries of a plain object keyed by data, such as byte counts by language. A failing value fails the object. */
export function entries<Parsed>(item: Schema<Parsed>): Schema<[key: string, value: Parsed][]> {
  return schema((value) => {
    const record = asRecord(value)

    if (!record) {
      return fail('Expected an object.')
    }

    const issues: ParseIssue[] = []
    const parsed: [string, Parsed][] = []

    for (const [key, entry] of Object.entries(record)) {
      const result = item['~standard'].validate(entry)

      if (result.issues) {
        issues.push(...result.issues.map(({ message, path = [] }) => ({ message, path: [key, ...path] })))
      } else {
        parsed.push([key, result.value])
      }
    }

    return issues.length > 0 ? { issues } : { value: parsed }
  })
}

/**
 * A field that may be absent. `undefined` is absent, but any value that is present must parse: unlike {@link withDefault},
 * a malformed value fails instead of passing as absent.
 */
export function optional<Parsed>(parser: Schema<Parsed>): Schema<Parsed | undefined> {
  return schema<Parsed | undefined>((value) => (value === undefined ? { value } : parser['~standard'].validate(value)))
}

/** `null` is absent, for a provider that sends `null` where it has nothing. Any other value must parse. */
export function nullable<Parsed>(parser: Schema<Parsed>): Schema<Parsed | undefined> {
  return schema<Parsed | undefined>((value) =>
    value === null ? { value: undefined } : parser['~standard'].validate(value),
  )
}

/** Uses `fallback` when the value is absent or does not parse, so a field the provider may omit never fails the object. */
export function withDefault<Parsed, Fallback>(parser: Schema<Parsed>, fallback: Fallback): Schema<Parsed | Fallback> {
  return schema<Parsed | Fallback>((value) => {
    const result = parser['~standard'].validate(value)

    return result.issues ? { value: fallback } : result
  })
}

/** Converts a parsed value. `convert` returns `undefined` for a value it cannot convert, which fails the parse. */
export function transform<Parsed, Converted>(
  parser: Schema<Parsed>,
  convert: (value: Parsed) => Converted | undefined,
): Schema<Converted> {
  return schema((value) => {
    const result = parser['~standard'].validate(value)

    if (result.issues) {
      return result
    }

    const converted = convert(result.value)

    return converted === undefined ? fail('Unexpected value.') : { value: converted }
  })
}

/**
 * The first of `parsers` that parses the value, for a provider field that comes in more than one shape, such as a
 * schema.org organization written as a name or as an object. Fails with the last parser's issues when none does.
 */
export function oneOf<const Parsers extends readonly Schema<unknown>[]>(
  ...parsers: Parsers
): Schema<Infer<Parsers[number]>> {
  return schema((value) => {
    let failed: ParseResult<Infer<Parsers[number]>> = fail('Expected a value.')

    for (const parser of parsers) {
      // Each parser yields one member of the union this schema declares.
      // eslint-disable-next-line typescript/no-unsafe-type-assertion
      const result = parser['~standard'].validate(value) as ParseResult<Infer<Parsers[number]>>

      if (!result.issues) {
        return result
      }

      failed = result
    }

    return failed
  })
}

/**
 * One value or an array of values, as JSON-LD writes a property that may repeat. Items that fail are dropped, and a
 * value that fails is no items.
 */
export function many<Parsed>(item: Schema<Parsed>): Schema<Parsed[]> {
  return schema((value) => ({
    value: [value]
      .flat()
      .map((entry) => item['~standard'].validate(entry))
      .flatMap((result) => (result.issues ? [] : [result.value])),
  }))
}

/**
 * A date `Date` can read, such as X's `Tue Jul 28 12:00:00 +0000 2026`, as an ISO 8601 string. Fails when it cannot
 * read the date.
 */
export const dateToIso: Schema<string> = transform(string, (text) => {
  const date = new Date(text)

  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
})

/** A Unix timestamp in seconds, as an ISO 8601 string. Fails when the date is out of range. */
export const unixSecondsToIso: Schema<string> = transform(number, (seconds) => {
  const date = new Date(seconds * 1000)

  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
})
