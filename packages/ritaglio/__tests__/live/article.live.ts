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
  expect(doc.bodyFrom).toBe('page')
  expect(doc.markdown).toContain('```\n// Detecting barcode scanner input via inter-keystroke timing')
  expect(doc.markdown).toContain('[Full UPC-A barcode schematic for 042000032339]')
  expect(doc.markdown).toContain('$$\n\\begin{aligned}')
  expect(doc.links).toContain('https://github.com/axenox/onscan.js/')
}, 30_000)

test.each([
  {
    url: 'https://paseo.sh/blog/i-was-wrong-about-electron',
    title: 'I was wrong about Electron',
    passages: ['<https://github.com/tauri-apps/plugins-workspace/issues/2150>', 'tradeoffs objectively.'],
  },
  {
    url: 'https://cintu07.github.io/posts/batch-invariance/',
    title: 'why speculative decoding changed my output',
    passages: ['## floats care about order', '## the receipts', '![fig. 1:'],
    authors: ['Pavan Kalyan'],
    publishedAt: '2026-10-26',
  },
  {
    url: 'https://www.manning.com/books/knowledge-graphs-and-llms-in-action',
    title: 'Knowledge Graphs and LLMs in Action',
    passages: [
      '## about the book',
      'ISBN 9781633439894',
      '<https://github.com/alenegro81/knowledge-graphs-and-llms-in-action>',
    ],
    authors: ['Alessandro Negro', 'Vlastimil Kus', 'Giuseppe Futia', 'Fabio Montagna'],
    publishedAt: '2025-10-02',
    excluded: 'choose one free eBook per month',
  },
  {
    url: 'https://xuewyang.github.io/posts/kv/',
    title: 'KV cache internals: PagedAttention, RadixAttention, speculative decoding',
    passages: ['## A KV cache in PyTorch', '## Cheat sheet', '<https://arxiv.org/abs/2405.04434>', '```python'],
    authors: ['Xuewen Yang'],
    publishedAt: '2026-11-09T00:00:00Z',
  },
  {
    url: 'https://www.jamesbriggs.io/beating-jev-with-oss',
    title: 'Beating Jev with OSS',
    passages: ['## Building a Dataset', '![Reliability charts', '## What to Make of Local Decision Models'],
  },
  {
    url: 'https://durability.shirei.dev/concepts/',
    title: 'Concepts & guarantees',
    passages: ['## At-least-once execution', '```ts', '## Stable and experimental surfaces'],
  },
  {
    url: 'https://deusexperiments.com/research/how-do-models-lose-weight-without-crying/',
    title: 'How do models lose weight without crying?',
    passages: [
      '## Results Across Four Model Families',
      '## Updating From 25 Mistakes Without Forgetting',
      '<https://arxiv.org/abs/2106.09685>',
    ],
  },
  {
    url: 'https://blog.cloudflare.com/deno-joins-cloudflare/',
    title: 'Deno is joining Cloudflare',
    passages: ['### The Plan', '<https://github.com/cloudflare/workerd>'],
  },
  {
    url: 'https://blog.janestreet.com/writing-a-dsl-for-high-performance-parallel-programming-in-oxcaml/',
    title: 'Writing a DSL for high performance parallel programming in OxCaml',
    passages: ['```\n__global__ void kernel', 'Spmd.Kernel.create', '## How fast is the new backend?'],
  },
  {
    url: 'https://docs.pi.dev/latest/usage',
    title: 'Use Pi in the terminal',
    passages: [
      '```\n!git status\n```',
      '## Collect diagnostic information',
      '<https://docs.pi.dev/latest/configuration#agent-directory>',
    ],
  },
  {
    url: 'https://composio.dev/blog/replacing-our-postgres-queue-at-45-million-polls-a-day',
    title: 'Replacing our Postgres queue at 45 million polls a day',
    passages: ['```\ntype Timer struct {', '| Metric | Before | After |', '## Other things that need a clock'],
  },
  {
    url: 'https://www.prisma.io/blog/moving-prismas-control-plane-to-prisma-postgres',
    title: "How We Moved Prisma's Control Plane to Prisma Postgres Without Downtime",
    passages: [
      '### Does Postgres logical replication replicate schema changes?',
      '### How do you verify the data after logical replication finishes?',
      'SELECT c.relname AS table_without_primary_key',
      '<https://www.postgresql.org/docs/current/logical-replication.html>',
    ],
  },
  {
    url: 'https://vercel.com/blog/eve-is-now-generally-available',
    title: 'Introducing eve 1.0',
    passages: [
      '```typescript\nimport { defineWorkflowTool }',
      'npx eve@latest init my-agent',
      '### Start from a template',
    ],
  },
  {
    url: 'https://www.anthropic.com/claude-opus-5-5',
    title: 'Claude Opus 5.5',
    excluded: 'Terminal-Bench 4.0¹ |  |',
    passages: [
      '| Fable 5.1 |',
      '## Availability',
      'Financial firms need outputs that are consistently correct.',
      '<https://anthropic.com/claude-opus-5-5-system-card>',
    ],
  },
  {
    url: 'https://www.anthropic.com/research/components-of-agent-memory',
    title: 'The components of agent memory',
    passages: [
      '### Memory notes',
      '### Thinking backward, looking forward',
      '<https://github.com/anthropics/claude-quickstarts/tree/main/managed-agents/knowledge-wiki>',
    ],
  },
  {
    url: 'https://magic.dev/blog/pretraining',
    title: '>10x More Efficient Pretraining',
    passages: [
      '## Evaluating generalization',
      '## No shortcuts',
      'DeepSeek V4 Flash: 0.206 bpb',
      'DeepSeek V4 Flash: 0.415 bpb',
      '[^1]: ',
      '<https://arxiv.org/abs/2203.15556>',
    ],
  },
  {
    url: 'https://magic.dev/blog/100m-token-context-windows',
    title: '100M Token Context Windows',
    passages: [
      '## Evaluating Context Windows',
      '[^1]: ',
      '```\nCompletion YOJVrdjK',
      '<https://arxiv.org/abs/2312.00752>',
    ],
  },
  {
    url: 'https://research.meta.ai/blog/muse-spark-open',
    title: 'Introducing Muse Spark Open',
    passages: ['## Key Benchmarks', '## Get Started', '<https://huggingface.co/meta-models/Muse-Spark-Open-816B-A42B>'],
  },
  {
    url: 'https://openai.com/index/advancing-chip-design-with-our-models/',
    title: 'Advancing chip design with OpenAI models',
    excluded: '## Keep reading',
    passages: [
      '## Optimizing RISC-V cores',
      '## Designing a RISC-V core from a specification',
      '<https://openai.com/index/jalapeno-first-results/>',
    ],
  },
])(
  'extracts article content from $url',
  async ({ url, title, passages, excluded, authors, publishedAt }) => {
    const doc = await extractArticle(url)

    expect(doc.title).toContain(title)

    if (authors) {
      expect(doc.authors).toEqual([...authors])
      expect(doc.publishedAt).toBe(publishedAt)
    }

    for (const passage of passages) {
      expect(doc.markdown).toContain(passage)
    }

    if (excluded) {
      expect(doc.markdown).not.toContain(excluded)
    }
  },
  30_000,
)

test('extracts the π0 paper and article sections when the publisher serves HTML, and reports HTTP 429', async () => {
  const url = 'https://www.pi.website/blog/pi0'
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { Accept: 'text/html, application/xhtml+xml' },
  })
  const extraction = extractArticle(url, { fetch: async () => response, feed: 'off' })

  if (response.status === 429) {
    expect(await extraction.catch((error: unknown) => error)).toMatchObject({ code: 'rateLimited' })
    return
  }

  const doc = await extraction

  expect(doc.title).toContain('Our First Generalist Policy')
  expect(doc.markdown).toContain('### A cross-embodiment training mixture')
  expect(doc.links.some((link) => new URL(link).pathname.endsWith('.pdf'))).toBe(true)
}, 30_000)

test('extracts server-rendered OpenKernel rules or identifies an empty app shell', async () => {
  const url = 'https://openkernelchallenge.dev/rules'
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })

  expect(response.ok).toBe(true)
  const body = await response.clone().text()
  const extraction = extractArticle(url, { fetch: async () => response, feed: 'off' })

  if (/<body[^>]*>\s*<div id="root">\s*<\/div>(?:\s*<script\b[^>]*>[\s\S]*?<\/script>)*\s*<\/body>/i.test(body)) {
    expect(await extraction.catch((error: unknown) => error)).toMatchObject({ code: 'invalidDocument' })
    return
  }

  const doc = await extraction

  expect(doc.markdown).toContain('## Environment')
  expect(doc.markdown).toContain('## Validation')
  expect(doc.links).toContain(new URL('/terms.pdf', url).href)
}, 30_000)

test('reads a PDF as the text of its pages', async () => {
  const doc = await extractArticle('https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf')

  expect(doc).toMatchObject({ title: 'dummy', bodyFrom: 'pdf', pageCount: 1, pagesRead: 1 })
  expect(doc.markdown).toBe('# dummy\n\n<!-- page 1 -->\n\nDummy PDF file\n')
}, 30_000)

test('handles the ACM ePDF according to the publisher response', async () => {
  const url = 'https://dl.acm.org/doi/epdf/10.1145/3808346'
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  // One response serves the one request, so a PDF is reported and not downloaded.
  const extraction = extractArticle(url, { fetch: async () => response, feed: 'off', pdf: false })

  if ([401, 403].includes(response.status)) {
    expect(await extraction.catch((error: unknown) => error)).toMatchObject({
      code: 'accessDenied',
      status: response.status,
    })
    return
  }

  if (response.ok && response.headers.get('content-type')?.startsWith('application/pdf')) {
    expect(await extraction.catch((error: unknown) => error)).toMatchObject({ code: 'invalidDocument' })
    return
  }

  const doc = await extraction

  expect(doc.title).toContain('Evolving Abstract Transformers')
  expect(doc.markdown.toLowerCase()).toContain('abstract interpretation')
}, 30_000)
