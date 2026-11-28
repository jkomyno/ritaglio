import { expect, test } from 'bun:test'
import { extractHuggingFace } from 'ritaglio/huggingface'

test.each([
  ['jkomyno/minilmv2-l6-h384-ner-en-it-q8', 'onnx', 'quantized'],
  ['thinkingmachines/Inkling-2-Mini', 'safetensors', undefined],
  ['nokeepai/Inkling-2-Mini-Unbound', 'safetensors', 'finetune'],
  ['Lucebox/LuceLoop-26B-Fast-GGUF', 'gguf', 'quantized'],
] as const)(
  'extracts the card and artifacts for %s',
  async (id, format, relation) => {
    const url = 'https://huggingface.co/' + id
    const doc = await extractHuggingFace(url)

    expect(doc.repoType).toBe('model')

    if (doc.repoType !== 'model') {
      throw new Error('Expected model')
    }

    expect(doc.card?.sourceUrl).toBe(url + '/blob/' + doc.commit + '/README.md')
    expect(doc.card?.authorMarkdown.length).toBeGreaterThan(100)
    expect(doc.revisionBytes).toBeGreaterThan(0)
    const model = doc.model
    const variants = model.variants.filter((v) => v.format === format)

    expect(variants.length).toBeGreaterThan(0)
    expect(variants[0].bytes).toBeGreaterThan(0)

    if (relation) {
      expect(model.baseModels.map((base) => base.relation)).toContain(relation)
    }

    if (format === 'onnx') {
      expect(model.architectures).toContain('RobertaForTokenClassification')
      expect(model.quantization.tags).toContain('int8')
      expect(doc.languages).toContain('it')
    } else if (format === 'gguf') {
      expect(model.parameters.gguf).toBeGreaterThan(0)
      expect(model.baseModels.map((base) => base.id)).toContain('thinkingmachines/Inkling-2-Mini')
      expect(variants.map((v) => v.quantization)).toContain('IQ4_NL')
      expect(variants.find((v) => v.quantization === 'UD-Q8_K_XL')?.encoding).toBe('Q8_K_XL')
    } else {
      expect(model.architectures).toContain('Inkling2LoopForConditionalGeneration')
      expect(model.quantization.algorithm).toBe('NVFP4')
      expect(model.parameters.safetensors).toBeGreaterThan(0)
      expect(model.parameters.knownByDtype.BF16).toBeGreaterThan(0)

      if (relation) {
        expect(model.baseModels.map((base) => base.id)).toContain('thinkingmachines/Inkling-2-Mini')
      }
    }
  },
  30_000,
)

test('extracts FineWeb configurations and the revision size', async () => {
  const doc = await extractHuggingFace('https://huggingface.co/datasets/HuggingFaceFW/fineweb')

  expect(doc.repoType).toBe('dataset')

  if (doc.repoType !== 'dataset') {
    throw new Error('Expected dataset')
  }

  expect(doc.card?.authorMarkdown).toContain('FineWeb')
  expect(doc.dataset.configurations).toContainEqual({ name: 'sample-10BT', splits: ['train'] })
  expect(doc.dataset.formats).toContain('parquet')
  expect(doc.revisionBytes).toBeGreaterThan(10 ** 12)
  expect(doc.licenses).toContain('odc-by')
}, 30_000)
