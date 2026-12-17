import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { extractGitHub } from 'ritaglio/github'

test.each([
  ['jkomyno/uniku', 'generation speed and bundle size'],
  ['jkomyno/esmwell', 'hard timeouts, dependency resolution'],
])(
  'extracts the public README of %s',
  async (repo, passage) => {
    const url = 'https://github.com/' + repo
    const result = await extractGitHub(url)

    expect(result.canonicalUrl).toBe(url)
    expect(result.readme?.sourceUrl).toStartWith(url + '/blob/' + result.commit + '/')
    expect(result.readme?.markdown).toContain(passage)
    expect(result.license?.spdxId).toBe('MIT')
    expect(result.license?.text).toContain('Permission is hereby granted')
    expect(result.license?.sourceUrl).toStartWith(url + '/blob/' + result.commit + '/')
    expect(result.languages?.[0]?.name).toBe('TypeScript')

    const db = new Database(':memory:')

    try {
      db.exec('CREATE VIRTUAL TABLE docs USING fts5(url UNINDEXED, citation UNINDEXED, markdown)')
      db.query('INSERT INTO docs VALUES (?, ?, ?)').run(
        result.canonicalUrl,
        result.readme?.sourceUrl ?? '',
        result.markdown,
      )
      const hit = db
        .query<{ url: string; citation: string; passage: string }, [string]>(
          "SELECT url, citation, snippet(docs, 2, '', '', '…', 20) AS passage FROM docs WHERE docs MATCH ?",
        )
        .get('"' + passage + '"')

      expect(hit).toMatchObject({
        url,
        citation: result.readme?.sourceUrl,
      })
      expect(hit?.passage).toContain(passage)
    } finally {
      db.close()
    }
  },
  30_000,
)
