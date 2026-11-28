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
      repoType: 'model',
      model: {
        architectures: ['Demo'],
        quantization: { algorithm: 'q4' },
        baseModels: [{ id: 'example/base', relation: 'quantized' }],
      },
      card: { sourceUrl: url + '/blob/' + commit + '/README.md', authorMarkdown: '# Demo\n\n---\n\nText' },
    })

    if (result.repoType !== 'model') {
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
    repoType: 'dataset',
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

  expect(result).toMatchObject({ code: 'upstreamFailure' })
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
  [Response.json({ ...model, sha: 'bad' }), 'invalidDocument'],
  [new Response(null, { status: 401 }), 'unavailable'],
  [new Response(null, { status: 403 }), 'accessDenied'],
  [new Response(null, { status: 429 }), 'rateLimited'],
] as const)('reports typed Hub failures', async (response, code) => {
  const result = await extractHuggingFace(url, { fetch: async () => response }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code })
})

test('reports a refused token as accessDenied, not a missing repository', async () => {
  const result = await extractHuggingFace(url, {
    env: { HF_TOKEN: 'expired' },
    fetch: async () => new Response(null, { status: 401 }),
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'accessDenied', status: 401 })
})

test.each(['', '.', '..'])('rejects the revision %p as invalidOptions before any request', async (revision) => {
  const result = await extractHuggingFace(url, {
    revision,
    fetch: async () => {
      throw new Error('Unexpected request')
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'invalidOptions', moduleName: 'ritaglio/huggingface' })
})

test('aborts the sibling reads when one of them fails', async () => {
  let treesize: AbortSignal | undefined
  const result = await extractHuggingFace(url, {
    fetch: async (input, init) => {
      if (input.startsWith(api + '?')) {
        return Response.json(model)
      }

      if (input.includes('/treesize/')) {
        treesize = init?.signal ?? undefined
        return new Promise(() => {})
      }

      return new Response(null, { status: input.endsWith('/README.md') ? 500 : 404 })
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'upstreamFailure', status: 500 })
  expect(treesize?.aborted).toBe(true)
})

test('renders card HTML and author links safely, keeping the card verbatim', async () => {
  const card = [
    '<div align="center">',
    '  <img src="assets/logo.png" alt="Logo" width="200">',
    '</div>',
    '',
    '<table><tr><th>Task</th><th>Score</th></tr><tr><td>Eval</td><td>91</td></tr></table>',
    '',
    'See the [config](config.json), a [trap](javascript:alert(1)) and ![chart](https://cdn.example/chart.png).',
    '',
    'Inline <b>bold</b> text<script>alert(1)</script> and `<kept>` code.',
    '',
    '```html',
    '<div>example</div>',
    '```',
  ].join('\n')
  const doc = await extractHuggingFace(url, {
    fetch: async (input) => {
      if (input.startsWith(api + '?')) {
        return Response.json({ ...model, siblings: [] })
      }

      return input.endsWith('/README.md') ? new Response(card) : new Response(null, { status: 404 })
    },
  })
  const blob = url + '/blob/' + commit + '/'
  const resolve = url + '/resolve/' + commit + '/'

  expect(doc.card?.authorMarkdown).toBe(card)
  expect(doc.citationUrl).toBe(blob + 'README.md')
  expect(doc.markdown).toContain('![Logo](<' + resolve + 'assets/logo.png>)')
  expect(doc.markdown).toContain('| Task | Score |\n| --- | --- |\n| Eval | 91 |')
  expect(doc.markdown).toContain(
    'See the [config](<' + blob + 'config.json>), a trap and ![chart](<https://cdn.example/chart.png>).',
  )
  expect(doc.markdown).toContain('Inline **bold** text and `<kept>` code.')
  expect(doc.markdown).toContain('```html\n<div>example</div>\n```')
  expect(doc.markdown).not.toContain('alert')
  expect(doc.links).toEqual([blob + 'config.json'])
  expect(doc.images).toEqual([resolve + 'assets/logo.png', 'https://cdn.example/chart.png'])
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

  expect(result).toMatchObject({ code: 'invalidUrl' })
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

  if (result.repoType !== 'model') {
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
