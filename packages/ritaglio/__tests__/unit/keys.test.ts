import { expect, test } from 'bun:test'
import { extractGitHub } from 'ritaglio/github'
import { extractHuggingFace } from 'ritaglio/huggingface'

const commit = 'abcde'.repeat(8)

test('reads snake_case Hub fields but keeps dtype labels and the author documents verbatim', async () => {
  const url = 'https://huggingface.co/example/demo'
  const cardData = { base_model: 'example/base', library_name: 'transformers', license: 'mit' }
  const config = { model_type: 'demo', text_config: { max_position_embeddings: 8192 } }
  const result = await extractHuggingFace(url, {
    fetch: async (input) => {
      const { pathname } = new URL(input)

      if (pathname === '/api/models/example/demo') {
        return Response.json({
          id: 'example/demo',
          sha: commit,
          private: false,
          pipeline_tag: 'text-generation',
          cardData,
          safetensors: { total: 15, parameters: { BF16: 10, F8_E4M3: 5 } },
          siblings: [{ rfilename: 'config.json' }],
        })
      }

      if (pathname.endsWith('/config.json')) {
        return Response.json(config)
      }

      return new Response(null, { status: 404 })
    },
  })

  if (result.repoType !== 'model') {
    throw new Error('Expected a model')
  }

  expect(result.model).toMatchObject({
    task: 'text-generation',
    library: 'transformers',
    modelType: 'demo',
    contextLength: 8192,
    baseModels: [{ id: 'example/base' }],
    parameters: { byDtype: { BF16: 10, F8_E4M3: 5 }, knownByDtype: { BF16: 10, F8_E4M3: 5 } },
  })
  expect(result.cardData).toEqual(cardData)
  expect(result.model.config).toEqual(config)
  expect(result.licenses).toEqual(['mit'])
})

test('keeps dataset split names that look like snake_case keys', async () => {
  const result = await extractHuggingFace('https://huggingface.co/datasets/example/demo', {
    fetch: async (input) => {
      if (new URL(input).pathname === '/api/datasets/example/demo') {
        return Response.json({
          id: 'example/demo',
          sha: commit,
          private: false,
          cardData: {
            configs: [
              { config_name: 'paired', data_files: { train_pairs: 'a.parquet', validation_matched: 'b.parquet' } },
            ],
            dataset_info: { config_name: 'mnli', splits: { test_mismatched: { num_bytes: 1 } } },
          },
        })
      }

      return new Response(null, { status: 404 })
    },
  })

  if (result.repoType !== 'dataset') {
    throw new Error('Expected a dataset')
  }

  expect(result.dataset.configurations).toEqual([
    { name: 'paired', splits: ['train_pairs', 'validation_matched'] },
    { name: 'mnli', splits: ['test_mismatched'] },
  ])
})

test('a __proto__ key in provider JSON cannot supply inherited fields', async () => {
  // Without the guard, the copy's prototype would become { stargazersCount: 5 } and the metadata would validate.
  const repository =
    '{"__proto__":{"stargazers_count":5},"private":false,"full_name":"example/demo","default_branch":"main",' +
    '"description":null,"topics":[]}'
  const result = extractGitHub('https://github.com/example/demo', {
    fetch: async (input) =>
      new URL(input).pathname === '/repos/example/demo'
        ? new Response(repository, { headers: { 'Content-Type': 'application/json' } })
        : new Response(null, { status: 404 }),
  })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'invalidDocument' })
})
