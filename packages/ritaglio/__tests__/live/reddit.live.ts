import { describe, expect, test } from 'bun:test'
import { extractReddit } from 'ritaglio/reddit'

const env = { REDDIT_ACCESS_TOKEN: process.env.REDDIT_ACCESS_TOKEN }
describe.each(['keyless', 'OAuth'] as const)('%s submissions', (mode) => {
  const options = mode === 'OAuth' ? { env } : undefined
  const live = test.skipIf(mode === 'OAuth' && !env.REDDIT_ACCESS_TOKEN)

  live(
    'keeps the TypeScript 7 announcement and its discussion separately addressable',
    async () => {
      const post = await extractReddit(
        'https://www.reddit.com/r/javascript/comments/1uqx3n9/announcing_typescript_70/',
        options,
      )

      expect(post.postType).toBe('link')
      expect(post.title).toBe('Announcing TypeScript 7.0')
      expect(post.author).toBe('DanielRosenwasser')
      expect(post.destinationUrl).toBe('https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/')
      expect(post.links).toContain('https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/')
      expect(post.canonicalUrl).toContain('/comments/1uqx3n9/')
    },
    30_000,
  )

  live(
    'keeps the Inkling 2 Mini benchmark table and command line',
    async () => {
      const post = await extractReddit(
        'https://www.reddit.com/r/LocalLLaMA/comments/1y6f4ms/whats_everyones_inkling_2_mini_speed_getting/',
        options,
      )

      expect(post.postType).toBe('self')
      expect(post.authorMarkdown).toMatch(/\|?\s*ubatch\s*\|\s*each tensor/i)
      expect(post.markdown).toContain('llama-server.exe')
      expect(post.markdown).toContain('25.8 GB')
    },
    30_000,
  )

  live(
    'keeps the Opus 5.5 announcement text and Anthropic release link',
    async () => {
      const post = await extractReddit(
        'https://www.reddit.com/r/Anthropic/comments/1wnecjb/introducing_claude_opus_55_the_first_model_in_our/',
        options,
      )

      expect(post.title).toContain('Introducing Claude Opus 5.5')
      expect(post.authorMarkdown).toContain('External evaluators')
      expect(
        post.links.some(
          (link) =>
            /^(?:www\.)?anthropic\.com$/.test(new URL(link).hostname) && new URL(link).pathname === '/claude-opus-5-5',
        ),
      ).toBe(true)
    },
    30_000,
  )
})
