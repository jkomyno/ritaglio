import { expect, test } from 'bun:test'
import { extractArticle } from 'ritaglio/article'

test('extracts Google Research figures and captions across sibling sections', async () => {
  const doc = await extractArticle('https://research.google/blog/supercharging-transformer-residual-connections/')

  expect(doc.title).toBe('Supercharging transformer residual connections')
  expect(doc.markdown).toContain('## Experiments and results')
  expect(doc.markdown).toContain('## Acknowledgements')
  expect(doc.images.some((src) => src.includes('NetworkComparison'))).toBe(true)
  expect(doc.markdown).toContain('Comparison between a standard residual network')
  expect(doc.markdown).not.toContain('Other posts of interest')
}, 30_000)

test('keeps the Inkling notes and outbound research references', async () => {
  const doc = await extractArticle('https://sunt-ing.github.io/en/p/inkling-2-small/')

  expect(doc.title).toBe('Interpreting Inkling 2 Small')
  expect(doc.markdown).toContain('## Architecture and Pretraining')
  expect(doc.markdown).toContain('## References')
  expect(doc.links).toContain('https://arxiv.org/abs/2605.02105')
}, 30_000)

test('keeps the barcode snippet, diagram references and equations when RSS provides a summary', async () => {
  const doc = await extractArticle('https://jkomyno.dev/writing/barcode-scanners-are-keyboards-with-extra-steps/', {
    feed: 'prefer',
  })

  expect(doc.feedUrl).toBe('https://jkomyno.dev/rss.xml')
  expect(doc.source).toBe('page')
  expect(doc.markdown).toContain('```\n// Detecting barcode scanner input via inter-keystroke timing')
  expect(doc.markdown).toContain('[Full UPC-A barcode schematic for 042000032339]')
  expect(doc.markdown).toContain('$$\n\\begin{aligned}')
  expect(doc.links).toContain('https://github.com/axenox/onscan.js/')
}, 30_000)
