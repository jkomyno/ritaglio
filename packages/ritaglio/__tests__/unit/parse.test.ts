import { expect, test } from 'bun:test'
import { parseExtraction } from 'ritaglio/schema'
import {
  array,
  boolean,
  entries,
  lazy,
  literal,
  many,
  number,
  object,
  oneOf,
  parse,
  string,
  transform,
  unixSecondsToIso,
  nullable,
  optional,
  unknown,
  withDefault,
} from '../../src/internal/parse'
import type { Schema } from '../../src/internal/parse'

test('object keeps the listed fields, drops the rest, and reports each failing field with its path', () => {
  const user = object({ name: string, admin: boolean, address: object({ city: string }) })

  expect(parse(user, { name: 'Ada', admin: true, address: { city: 'London', zip: 1 }, extra: 1 })).toEqual({
    value: { name: 'Ada', admin: true, address: { city: 'London' } },
  })
  expect(parse(user, { name: 1, address: { city: 2 } })).toEqual({
    issues: [
      { message: 'Expected a string.', path: ['name'] },
      { message: 'Expected a boolean.', path: ['admin'] },
      { message: 'Expected a string.', path: ['address', 'city'] },
    ],
  })
  expect(parse(user, [])).toEqual({ issues: [{ message: 'Expected an object.' }] })
  expect(parse(user, null)).toEqual({ issues: [{ message: 'Expected an object.' }] })
})

test('object ignores inherited properties', () => {
  expect(parse(object({ constructor: string }), {}).issues).toEqual([
    { message: 'Expected a string.', path: ['constructor'] },
  ])
})

test('withDefault sets the default for an absent field and for one that does not parse', () => {
  const field = object({ count: withDefault(number, 0), note: withDefault(string, undefined) })

  expect(parse(field, {})).toEqual({ value: { count: 0, note: undefined } })
  expect(parse(field, { count: '3', note: 4 })).toEqual({ value: { count: 0, note: undefined } })
  expect(parse(field, { count: 3, note: 'x' })).toEqual({ value: { count: 3, note: 'x' } })
})

test('number rejects values JSON cannot hold', () => {
  expect(parse(number, Number.NaN).issues).toBeDefined()
  expect(parse(number, Number.POSITIVE_INFINITY).issues).toBeDefined()
  expect(parse(number, '1').issues).toBeDefined()
  expect(parse(number, 1)).toEqual({ value: 1 })
})

test('unknown accepts anything, and transform fails on a value it cannot convert', () => {
  expect(parse(unknown, undefined)).toEqual({ value: undefined })

  const even = transform(number, (value) => (value % 2 === 0 ? value / 2 : undefined))

  expect(parse(even, 4)).toEqual({ value: 2 })
  expect(parse(even, 3).issues).toEqual([{ message: 'Unexpected value.' }])
  expect(parse(even, 'x').issues).toEqual([{ message: 'Expected a number.' }])
})

test('unixSecondsToIso converts seconds and rejects dates out of range', () => {
  expect(parse(unixSecondsToIso, 0)).toEqual({ value: '1970-01-01T00:00:00.000Z' })
  expect(parse(unixSecondsToIso, 1_700_000_000.5)).toEqual({ value: '2023-11-14T22:13:20.500Z' })
  expect(parse(unixSecondsToIso, 1e20).issues).toBeDefined()
})

test('a Ritaglio schema is a Standard Schema v1 value', () => {
  const standard = string['~standard']

  expect(standard.version).toBe(1)
  expect(standard.vendor).toBe('ritaglio')
  expect(standard.validate('x')).toEqual({ value: 'x' })
})

test('array parses every item and names the index of a failing one', () => {
  expect(parse(array(number), [1, 2])).toEqual({ value: [1, 2] })
  expect(parse(array(number), [1, 'x'])).toEqual({ issues: [{ message: 'Expected a number.', path: [1] }] })
  expect(parse(array(number), {})).toEqual({ issues: [{ message: 'Expected an array.' }] })
})

test('lazy parses a schema that contains itself', () => {
  interface Tree {
    name: string
    children: Tree[]
  }

  const tree: Schema<Tree> = object({ name: string, children: array(lazy(() => tree)) })

  expect(parse(tree, { name: 'a', children: [{ name: 'b', children: [] }] })).toEqual({
    value: { name: 'a', children: [{ name: 'b', children: [] }] },
  })
  expect(parse(tree, { name: 'a', children: [{ name: 1, children: [] }] }).issues).toEqual([
    { message: 'Expected a string.', path: ['children', 0, 'name'] },
  ])
})

test('literal accepts only the expected value', () => {
  expect(parse(literal('Listing'), 'Listing')).toEqual({ value: 'Listing' })
  expect(parse(literal('Listing'), 'listing')).toEqual({ issues: [{ message: 'Expected "Listing".' }] })
})

test('entries keeps every key of a map keyed by data, and reports a failing value with its key', () => {
  expect(parse(entries(number), JSON.parse('{"C++":1,"__proto__":2}'))).toEqual({
    value: [
      ['C++', 1],
      ['__proto__', 2],
    ],
  })
  expect(parse(entries(number), { C: '1' })).toEqual({ issues: [{ message: 'Expected a number.', path: ['C'] }] })
  expect(parse(entries(number), []).issues).toBeDefined()
})

test('optional fails a present malformed value that withDefault would hide, and nullable reads null as absent', () => {
  expect(parse(optional(string), undefined)).toEqual({ value: undefined })
  expect(parse(optional(string), null).issues).toBeDefined()
  expect(parse(optional(string), 'x')).toEqual({ value: 'x' })
  expect(parse(nullable(string), null)).toEqual({ value: undefined })
  expect(parse(nullable(string), 7).issues).toBeDefined()
  expect(parse(optional(nullable(string)), undefined)).toEqual({ value: undefined })
})

test('a Ritaglio schema declares its output type and decodes a result through ritaglio/schema', async () => {
  const output: NonNullable<(typeof string)['~standard']['types']>['output'] = 'typed'
  const decoded = await parseExtraction(object({ title: string, source: literal('article') }), {
    source: 'article',
    canonicalUrl: 'https://example.org/a',
    citationUrl: 'https://example.org/a',
    title: 'A',
    markdown: 'A\n',
    links: [],
    images: [],
  })

  expect(output).toBe('typed')
  expect(decoded).toEqual({ title: 'A', source: 'article' })
})

test('oneOf takes the first schema that parses, and fails with the last one when none does', () => {
  const name = oneOf(
    string,
    transform(object({ name: string }), ({ name: value }) => value),
  )

  expect(parse(name, 'Ada')).toEqual({ value: 'Ada' })
  expect(parse(name, { name: 'Ada', id: 1 })).toEqual({ value: 'Ada' })
  expect(parse(name, 1)).toEqual({ issues: [{ message: 'Expected an object.' }] })
})

test('many reads one value or an array of values, and drops the items that fail', () => {
  expect(parse(many(string), 'a')).toEqual({ value: ['a'] })
  expect(parse(many(string), ['a', 1, 'b'])).toEqual({ value: ['a', 'b'] })
  expect(parse(many(string), undefined)).toEqual({ value: [] })
})
