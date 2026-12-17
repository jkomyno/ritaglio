import { describe, expect, test } from 'bun:test'
import { parseAST } from 'md4x/napi'
import { extractArticle } from 'ritaglio/article'
import { extractArxiv } from 'ritaglio/arxiv'
import { extractGitHub } from 'ritaglio/github'
import { extractHackerNews } from 'ritaglio/hackernews'
import { extractHuggingFace } from 'ritaglio/huggingface'
import { extractReddit } from 'ritaglio/reddit'
import { extractX } from 'ritaglio/x'
import { extractYouTube } from 'ritaglio/youtube'

const redditUrl = 'https://www.reddit.com/r/example/comments/abc123/results/'
const post = {
  id: 'abc123',
  title: 'Results',
  is_self: true,
  subreddit: 'example',
  permalink: '/r/example/comments/abc123/results/',
  subreddit_type: 'public',
}

async function reddit(selftext: string) {
  return extractReddit(redditUrl, { fetch: async () => Response.json({ data: [{ ...post, selftext }] }) })
}

async function hackerNews(text: string) {
  const item = { type: 'comment', created_at_i: 1, title: null, url: null, points: null, text }
  const reply = { ...item, id: 2, author: 'b', children: [] }

  return extractHackerNews('https://news.ycombinator.com/item?id=1', {
    fetch: async () => Response.json({ ...item, id: 1, author: 'a', children: [reply] }),
  })
}

const hubUrl = 'https://huggingface.co/example/demo'
const commit = 'abcde'.repeat(8)
const blob = hubUrl + '/blob/' + commit + '/'
const resolve = hubUrl + '/resolve/' + commit + '/'

async function hub(card: string) {
  return extractHuggingFace(hubUrl, {
    fetch: async (input) => {
      if (input.startsWith('https://huggingface.co/api/models/example/demo?')) {
        return Response.json({ id: 'example/demo', sha: commit, private: false })
      }

      return input.endsWith('/README.md') ? new Response(card) : new Response(null, { status: 404 })
    },
  })
}

/** Attacks on the Markdown invariant: raw HTML, and link or image destinations that are not absolute http(s). */
const hostile = [
  '<div onclick="steal()">block</div>',
  '',
  'Hi <script>alert(1)</script> <img src=x onerror=alert(1)> <iframe src="https://evil.example"></iframe>',
  '',
  '[click](javascript:alert(1)) [obfuscated](java&#115;cript:alert(1)) [mail](mailto:a@b.example)',
  '',
  '![pixel](data:image/png;base64,AAAA) <javascript:alert(1)> <!-- hidden -->',
  '',
  '[ref]: javascript:alert(1)',
  '[bare]:',
  '  vbscript:msgbox(1)',
  '',
  'See [x][ref] and [y][bare].',
  '',
  '> quoted [split',
  '> label](javascript:alert(1))',
  '',
  '- [listed]: javascript:alert(1)',
  '',
  '<a href="javascript:alert(1)">anchor</a> <a href="https://user:pw@example.org/">userinfo</a>',
  '',
  '| a<br>b | <b>c</b> |',
  '| --- | --- |',
  '| <script>x</script> | d |',
].join('\n')

/** Raw HTML that stays inert in every renderer and that some sources emit on purpose. */
const INERT_HTML = new Set(['<br>', '<em>', '</em>'])

type Node = string | [string | null, Record<string, unknown>, ...Node[]]

function violations(markdown: string): string[] {
  const found: string[] = []

  function visit(node: Node): void {
    if (typeof node === 'string') {
      return
    }

    const [type, attributes, ...children] = node

    if (type === 'code' || type === 'pre') {
      return
    }

    if (type === 'html' && !children.every((child) => typeof child === 'string' && INERT_HTML.has(child.trim()))) {
      found.push('html: ' + JSON.stringify(children))
    }

    for (const key of ['href', 'src']) {
      const value = attributes[key]

      if (value !== undefined && (typeof value !== 'string' || !/^https?:\/\/[^/@]+(?:\/|$)/i.test(value))) {
        found.push(key + ': ' + JSON.stringify(value))
      }
    }

    children.forEach(visit)
  }

  for (const node of parseAST(markdown).nodes as Node[]) {
    visit(node)
  }

  return found
}

describe('author Markdown', () => {
  test.each([
    [
      'a fenced block',
      '```html\n<script>x</script>\n[a](javascript:b)\n```',
      '```html\n<script>x</script>\n[a](javascript:b)\n```',
    ],
    ['an unclosed fence', '~~~\n<b>bold</b>', '~~~\n<b>bold</b>'],
    ['code spans', '`<b>` and `` [x](javascript:y) ``', '`<b>` and `` [x](javascript:y) ``'],
    ['a javascript: link', 'Go [click *here*](javascript:alert(1)).', 'Go click *here*.'],
    ['a data: image', '![pixel](data:image/png;base64,AAAA)', 'pixel'],
    ['a relative image', '![chart](/media/c.png "Chart")', '![chart](<https://www.reddit.com/media/c.png> "Chart")'],
    ['a relative link', '[wiki](/r/example/wiki/)', '[wiki](<https://www.reddit.com/r/example/wiki/>)'],
    [
      'a safe reference definition',
      '[ref]: /wiki/page\n\nSee [x][ref].',
      '[ref]: <https://www.reddit.com/wiki/page>\n\nSee [x][ref].',
    ],
    ['an unsafe reference definition', '[ref]: javascript:alert(1)\n\nSee [x][ref].', '\nSee [x][ref].'],
    [
      'an HTML table block',
      '<table><tr><td>x</td></tr></table>',
      '&lt;table>&lt;tr>&lt;td>x&lt;/td>&lt;/tr>&lt;/table>',
    ],
    ['a script', 'Hi <script>alert(1)</script>', 'Hi &lt;script>alert(1)&lt;/script>'],
    ['autolinks', '<https://ok.example/> <javascript:alert(1)>', '<https://ok.example/> &lt;javascript:alert(1)>'],
    [
      'a nested badge',
      '[![b](https://img.example/b.svg)](https://ci.example/)',
      '[![b](<https://img.example/b.svg>)](<https://ci.example/>)',
    ],
    ['a comparison', 'a < b and 1 <2', 'a < b and 1 <2'],
    ['a label split across quoted lines', '> see [a\n> b](javascript:x)', '> see a\n> b'],
  ])('Reddit escapes %s', async (_, selftext, expected) => {
    const doc = await reddit(selftext)

    expect(doc.authorMarkdown).toBe(selftext)
    expect(doc.markdown).toBe('# Results\n\n' + expected + '\n')
  })

  test.each([
    ['a line break in a table row', '| a<br>b | c |\n| --- | --- |', '| a b | c |\n| --- | --- |'],
    ['a line break in prose', 'one<br>two<br>\nthree', 'one\\\ntwo\\\nthree'],
    ['an unsafe anchor', 'Read <a href="javascript:x">this</a>.', 'Read this.'],
    ['a relative anchor', 'Read <a href="docs/x.md">the docs</a>.', 'Read [the docs](<' + blob + 'docs/x.md>).'],
    ['an unsafe image', 'Logo: <img src="javascript:x" alt="logo">', 'Logo: '],
    ['a relative image', '<img src="logo.png" alt="Logo"> text', '![Logo](<' + resolve + 'logo.png>) text'],
    ['a comment', 'Text <!-- hidden --> more', 'Text  more'],
    ['a comment block', '<!-- Provide a summary\n\nof the model -->\nAfter.', '\nAfter.'],
  ])('Hugging Face renders %s', async (_, card, expected) => {
    const doc = await hub(card)

    expect(doc.card?.authorMarkdown).toBe(card)
    expect(doc.markdown.slice(doc.markdown.indexOf('\n\n') + 2)).toBe(expected + '\n')
  })

  test('collects only safe destinations', async () => {
    const doc = await reddit(
      '[a](https://a.example/) [b](javascript:x) ![c](https://c.example/c.png) <https://d.example/>',
    )

    expect(doc.links).toEqual(['https://a.example/', 'https://d.example/'])
    expect(doc.images).toEqual(['https://c.example/c.png'])
  })

  test('escapes brackets it cannot afford to scan', async () => {
    const doc = await reddit('['.repeat(20_000) + '](javascript:alert(1))')

    expect(violations(doc.markdown)).toEqual([])
  })
})

describe('every source keeps raw HTML and unsafe destinations out of its Markdown', () => {
  test('reddit', async () => {
    expect(violations((await reddit(hostile)).markdown)).toEqual([])
  })

  test('hackernews', async () => {
    const escaped = hostile.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

    expect(violations((await hackerNews(hostile)).markdown)).toEqual([])
    expect(violations((await hackerNews(escaped)).markdown)).toEqual([])
  })

  test('huggingface', async () => {
    const doc = await hub(hostile)

    expect(violations(doc.markdown)).toEqual([])
    expect(doc.links.every((link) => link.startsWith('https://'))).toBe(true)
  })

  test('article', async () => {
    const page =
      '<article><h1>T</h1><p>A <a href="javascript:x">link</a> <img src="javascript:y"> <script>z()</script></p>' +
      '<table><tr><th>K</th></tr><tr><td><p>one</p><p>two</p></td></tr></table><iframe src="https://evil.example"></iframe></article>'
    const doc = await extractArticle('https://example.org/a', {
      feed: 'off',
      fetch: async () => new Response(page, { headers: { 'Content-Type': 'text/html' } }),
    })

    expect(violations(doc.markdown)).toEqual([])
  })

  test.each([
    ['README.md', hostile],
    ['README', hostile],
    [
      'README.rst',
      '<div id="readme" data-path="README.rst"><p><a href="javascript:x">bad</a> <img src="data:x"> <span>&lt;b&gt;</span></p>' +
        '<table><tr><th>K</th></tr><tr><td>one<br>two</td></tr></table></div>',
    ],
  ])('github %s', async (path, readme) => {
    const doc = await extractGitHub('https://github.com/example/demo', {
      fetch: async (input) => {
        const { pathname } = new URL(input)

        if (pathname === '/repos/example/demo') {
          return Response.json({
            private: false,
            full_name: 'example/demo',
            default_branch: 'main',
            description: '<b>Demo</b>',
            topics: [],
            stargazers_count: 1,
          })
        }

        if (pathname === '/repos/example/demo/git/trees/HEAD') {
          return Response.json({ sha: 'a'.repeat(40), tree: [{ path, mode: '100644', type: 'blob' }] })
        }

        return pathname === '/repos/example/demo/languages' ? Response.json({}) : new Response(readme)
      },
    })

    expect(doc.readme?.path).toBe(path)
    expect(violations(doc.markdown)).toEqual([])
  })

  test('arxiv', async () => {
    const abs = 'https://arxiv.org/abs/2506.11992'
    const meta =
      '<meta content="' +
      abs +
      'v1" property="og:url"><meta name="citation_title" content="T <b>x</b>"><meta name="citation_author" content="A">' +
      '<meta name="citation_abstract" content="B."><a href="/html/2506.11992v1">HTML</a>'
    const paper =
      '<article class="ltx_document"><p>Let<math><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>be ' +
      '<a href="javascript:x">bad</a> <img src="data:x"> &lt;script&gt;</p></article>'
    const doc = await extractArxiv(abs, {
      fetch: async (url) => new Response(url === abs ? meta : paper, { headers: { 'Content-Type': 'text/html' } }),
    })

    expect(violations(doc.markdown)).toEqual([])
  })

  test('x', async () => {
    const status = {
      id: '123',
      author: { screen_name: 'writer', id: '99' },
      is_note_tweet: true,
      raw_text: {
        text: 'abcd <script>x</script> [a](javascript:b)',
        facets: [
          { type: 'italic', indices: [1, 3] },
          { type: 'bold', indices: [2, 4] },
        ],
      },
    }
    const doc = await extractX('https://x.com/writer/status/123', {
      fetch: async () => Response.json({ code: 200, status, thread: [] }),
    })

    expect(violations(doc.markdown)).toEqual([])
  })

  test('youtube', async () => {
    const id = 'dQw4w9WgXcQ'
    const doc = await extractYouTube('https://youtu.be/' + id, {
      fetch: async (input) =>
        input.includes('/api/timedtext')
          ? Response.json({ events: [{ tStartMs: 0, segs: [{ utf8: hostile }] }] })
          : Response.json({
              playabilityStatus: { status: 'OK' },
              videoDetails: { videoId: id, title: '<b>T</b>', author: 'A', channelId: 'C', shortDescription: hostile },
              captions: {
                playerCaptionsTracklistRenderer: {
                  captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?lang=en', languageCode: 'en' }],
                },
              },
            }),
    })

    expect(doc.transcript?.text).toBeDefined()
    expect(violations(doc.markdown)).toEqual([])
    expect(doc.links.every((link) => link.startsWith('https://'))).toBe(true)
  })
})
