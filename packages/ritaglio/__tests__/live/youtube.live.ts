import { expect, test } from 'bun:test'
import { extractYouTube } from 'ritaglio/youtube'

test('reads the first YouTube video with its uploader captions', async () => {
  const video = await extractYouTube('https://youtu.be/jNQXAC9IVRw')

  expect(video.title).toBe('Me at the zoo')
  expect(video.author).toBe('jawed')
  expect(video.publishedAt).toStartWith('2005-04-2')
  expect(video.transcript).toMatchObject({ language: 'en', generated: false })
  expect(video.transcript?.text).toContain('elephants')
  expect(video.markdown).toContain('## Transcript')
}, 30_000)

test('reads a dubbed video in its original language and drops styled duplicate cues', async () => {
  const video = await extractYouTube('https://www.youtube.com/watch?v=0e3GPea1Tyg')
  const segments = video.transcript?.segments ?? []

  expect(video.author).toBe('MrBeast')
  expect(video.transcript?.language).toStartWith('en')
  expect(video.transcript?.text).not.toMatch(/\u200b/)
  const previous = (index: number) => segments[index - 1]

  expect(
    segments.some(
      (segment, index) => segment.startMs === previous(index)?.startMs && segment.text === previous(index)?.text,
    ),
  ).toBe(false)
  expect(video.links).toContain('https://mrbeast.store/')
}, 30_000)

test('reports a missing video as unavailable', async () => {
  const error = await extractYouTube('https://www.youtube.com/watch?v=aaaaaaaaaaa').catch((failure: unknown) => failure)

  expect(error).toMatchObject({ code: 'unavailable', moduleName: 'ritaglio/youtube' })
}, 30_000)
