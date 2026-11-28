import type { Dtype } from '@huggingface/hub'
import type { GGMLFileQuantizationType } from '@huggingface/tasks'
import { expect, expectTypeOf, test } from 'bun:test'
import {
  extractHuggingFace,
  isSafetensorsDtype,
  isGgufFileEncoding,
  ggufFileEncodingSchema,
  safetensorsDtypeSchema,
  type GgufFileEncoding,
  type SafetensorsDtype,
} from 'ritaglio/huggingface'
import * as z from 'zod/mini'

const id = 'example/demo'
const url = 'https://huggingface.co/' + id
const commit = 'abcde'.repeat(8)
const api = 'https://huggingface.co/api/models/' + id
const model = {
  id,
  sha: commit,
  private: false,
  usedStorage: 400,
  cardData: { base_model: 'example/base' },
  tags: ['base_model:quantized:example/base'],
  siblings: [
    { rfilename: 'config.json', size: 10 },
    { rfilename: 'weights-00001-of-00002.safetensors', size: 30 },
    { rfilename: 'weights-00002-of-00002.safetensors', size: 40 },
    { rfilename: 'lite Q4_K_M.gguf' },
    { rfilename: 'incomplete-00001-of-00003.gguf', size: 100 },
  ],
}

test.each([undefined, {}, { HF_TOKEN: 'fixture' }])(
  'pins all content reads and uses only supplied credentials',
  async (env) => {
    const seen: string[] = []
    const result = await extractHuggingFace(url, {
      env,
      revision: 'release/one',
      fetch: async (input, init) => {
        seen.push(input)
        expect(new Headers(init?.headers).get('authorization')).toBe(env?.HF_TOKEN ? 'Bearer fixture' : null)

        if (input === api + '/revision/release%2Fone?blobs=true') {
          return Response.json(model)
        }

        if (input === api + '/treesize/' + commit) {
          return Response.json({ size: 100 })
        }

        if (input === url + '/raw/' + commit + '/README.md') {
          return new Response('---\r\nlanguage: en\r\n---\r\n# Demo\n\n---\n\nText')
        }

        if (input === url + '/raw/' + commit + '/config.json') {
          return Response.json({
            architectures: ['Demo'],
            quantization_config: { quant_method: 'example', quant_algo: 'q4' },
          })
        }

        throw new Error('Unexpected request')
      },
    })

    expect(seen).toHaveLength(4)
    expect(result).toMatchObject({
      id,
      commit,
      canonicalUrl: url,
      revisionBytes: 100,
      usedStorageBytes: 400,
      kind: 'model',
      model: {
        architectures: ['Demo'],
        quantization: { algorithm: 'q4' },
        baseModels: [{ id: 'example/base', relation: 'quantized' }],
      },
      card: { sourceUrl: url + '/blob/' + commit + '/README.md', markdown: '# Demo\n\n---\n\nText' },
    })

    if (result.kind !== 'model') {
      throw new Error('Expected model')
    }

    expect(result.model.variants[0].bytes).toBe(70)
    expect(result.model.variants[0].files).toHaveLength(2)
    expect(result.model.variants[1].bytes).toBeUndefined()
    expect(result.model.variants[1].quantization).toBe('Q4_K_M')
    expect(result.model.variants[2].bytes).toBeUndefined()
    expect(result.model.variants[1].files[0].url).toBe(url + '/blob/' + commit + '/lite%20Q4_K_M.gguf')
    expect(result.model.parameters.gguf).toBeUndefined()
    expect(result.markdown).toContain('q4')
  },
)

test('uses dataset metadata and the root size without listing or fetching dataset files', async () => {
  const requests: string[] = []
  const result = await extractHuggingFace('https://huggingface.co/datasets/example/demo', {
    fetch: async (input) => {
      requests.push(input)
      const u = new URL(input)

      if (u.pathname === '/api/datasets/' + id) {
        expect(u.searchParams.getAll('expand')).not.toContain('siblings')
        return Response.json({
          id,
          sha: commit,
          private: false,
          cardData: {
            dataset_info: { splits: [{ name: 'test' }] },
            configs: [{ config_name: 'default', data_files: [{ split: 'train', path: 'data/*.parquet' }] }],
          },
        })
      }

      if (u.pathname === '/api/datasets/' + id + '/treesize/' + commit) {
        return Response.json({ size: 0 })
      }

      if (u.pathname === '/datasets/' + id + '/raw/' + commit + '/README.md') {
        return new Response(null, { status: 404 })
      }

      throw new Error('Unexpected URL')
    },
  })

  expect(requests).toHaveLength(3)
  expect(result).toMatchObject({
    kind: 'dataset',
    revisionBytes: 0,
    dataset: { configurations: [{ name: 'default', splits: ['train', 'test'] }] },
  })
  expect(result.card).toBeUndefined()
})

test('does not forward an HF token to an external redirect', async () => {
  const requests: string[] = []
  const result = await extractHuggingFace(url, {
    env: { HF_TOKEN: 'fixture' },
    fetch: async (input) => {
      requests.push(input)
      return Response.redirect('https://other.example/card', 302)
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'upstream_failure' })
  expect(requests).toEqual([api + '?blobs=true'])
})

test('public gated metadata survives restricted optional files', async () => {
  const doc = await extractHuggingFace(url, {
    fetch: async (input) =>
      input.startsWith(api + '?')
        ? Response.json({ ...model, gated: 'manual', config: { model_type: 'demo' } })
        : new Response(null, { status: 403 }),
  })

  expect(doc).toMatchObject({ gated: 'manual', model: { modelType: 'demo' } })
  expect(doc.card).toBeUndefined()
  expect(doc.revisionBytes).toBeUndefined()
})

test.each([
  [Response.json({ ...model, private: true }), 'unavailable'],
  [Response.json({ ...model, sha: 'bad' }), 'invalid_document'],
  [new Response(null, { status: 401 }), 'access_denied'],
  [new Response(null, { status: 429 }), 'rate_limited'],
] as const)('reports typed Hub failures', async (response, code) => {
  const result = await extractHuggingFace(url, { fetch: async () => response }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code })
})

test.each([
  'https://huggingface.co.evil.test/a/b',
  'https://huggingface.co/spaces/a/b',
  'https://huggingface.co/buckets/a/b',
  'https://x@huggingface.co/a/b',
])('rejects %s before fetching', async (input) => {
  const result = await extractHuggingFace(input, {
    fetch: async () => {
      throw new Error('Unexpected request')
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'invalid_url' })
})

test('exposes the Hub vocabularies as literal types, validators and JSON Schema enums', () => {
  expectTypeOf<SafetensorsDtype>().toEqualTypeOf<Dtype>()
  expectTypeOf<GgufFileEncoding>().toEqualTypeOf<keyof typeof GGMLFileQuantizationType>()
  expect(safetensorsDtypeSchema.type).toBe('string')
  expect(ggufFileEncodingSchema.type).toBe('string')
  expect(safetensorsDtypeSchema.enum.every(isSafetensorsDtype)).toBe(true)
  expect(ggufFileEncodingSchema.enum.every(isGgufFileEncoding)).toBe(true)
  expect(isSafetensorsDtype('FP16')).toBe(false)
  expect(isGgufFileEncoding('I8')).toBe(false)
  const dtype = z.enum(safetensorsDtypeSchema.enum)

  expectTypeOf<z.infer<typeof dtype>>().toEqualTypeOf<SafetensorsDtype>()
  expect(dtype.parse('F16')).toBe('F16')
})

test('preserves mixed and unknown precisions alongside recognized counts and file encodings', async () => {
  const siblings = [
    'demo-F16-UD-Q8_K_XL-00001-of-00002.gguf',
    'IQ4_NL-16GB.gguf',
    'demo-q12_Future.gguf',
    'demo-fp16.gguf',
    'demo-MXFP4_MOE.gguf',
    'Q4_K_M/model.gguf',
    'demo-Q4_K_M.onnx',
  ].map((rfilename) => ({ rfilename }))
  const result = await extractHuggingFace(url, {
    fetch: async (input) =>
      input === api + '?blobs=true'
        ? Response.json({
            ...model,
            siblings,
            safetensors: { parameters: { F16: 0, U8: 8, BF16: 2, NEW: 4, F32: -1, I8: '2' } },
          })
        : new Response(null, { status: 404 }),
  })

  if (result.kind !== 'model') {
    throw new Error('Expected model')
  }

  const { parameters, variants } = result.model

  expect(parameters.byDtype).toEqual({ F16: 0, U8: 8, BF16: 2, NEW: 4 })
  expect(parameters.knownByDtype).toEqual({ F16: 0, U8: 8, BF16: 2 })
  expect(variants.map((v) => [v.quantization, v.encoding])).toEqual([
    ['UD-Q8_K_XL', 'Q8_K_XL'],
    ['IQ4_NL', 'IQ4_NL'],
    ['q12_Future', undefined],
    ['fp16', 'F16'],
    ['MXFP4_MOE', 'MXFP4_MOE'],
    [undefined, undefined],
    [undefined, undefined],
  ])
})
