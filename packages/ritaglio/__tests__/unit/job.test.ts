import { expect, test } from 'bun:test'
import { classify, extract } from 'ritaglio'
import { extractArticle } from 'ritaglio/article'
import { extractJob, JOB_BOARDS, JobError, type JobBoard } from 'ritaglio/job'

const fixture = (path: string) => Bun.file(new URL('../fixtures/' + path, import.meta.url))
const json = async (path: string) =>
  new Response(await fixture('job/' + path).text(), { headers: { 'content-type': 'application/json' } })
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })

/** A fetch that answers each URL from `responses` and records the URLs asked for, failing on any other. */
function serve(responses: Record<string, () => Promise<Response> | Response>) {
  const requested: string[] = []
  const fetch = async (url: string) => {
    requested.push(url)

    const respond = responses[url]

    if (!respond) {
      throw new Error('Unexpected request: ' + url)
    }

    return respond()
  }

  return { fetch, requested }
}

const rope =
  'A rope keeps a document as a tree of short strings, so an edit in the middle of a long file touches a few nodes and not the whole text. '
const careersPage = (linked: unknown, extraHead = '') =>
  html(
    '<html><head><title>Careers</title>' +
      extraHead +
      '<script type="application/ld+json">' +
      JSON.stringify(linked) +
      '</script></head><body><div id="root"></div></body></html>',
  )

test.each<[string, JobBoard, string]>([
  [
    'https://jobs.ashbyhq.com/black-forest-labs/b43721bf-db43-4741-a9b7-1c8363e2931d',
    'ashby',
    'job:ashby:black-forest-labs/b43721bf-db43-4741-a9b7-1c8363e2931d',
  ],
  [
    'https://jobs.gem.com/mimicrobotics-com/am9icG9zdDq1RiGgW4veff_Dl5151Em2',
    'gem',
    'job:gem:mimicrobotics-com/am9icG9zdDq1RiGgW4veff_Dl5151Em2',
  ],
  [
    'https://job-boards.greenhouse.io/planetscale/jobs/4052805009',
    'greenhouse',
    'job:greenhouse:planetscale/4052805009',
  ],
  [
    'https://boards.greenhouse.io/figma/jobs/6280374004?gh_jid=6280374004',
    'greenhouse',
    'job:greenhouse:figma/6280374004',
  ],
  [
    'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
    'lever',
    'job:lever:palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
  ],
  [
    'https://jobs.eu.lever.co/example/6ed76ce8-4156-4b60-b120-403538bd66cd',
    'lever',
    'job:lever:eu/example/6ed76ce8-4156-4b60-b120-403538bd66cd',
  ],
  ['https://personio.recruitee.com/o/api-job-berlin', 'recruitee', 'job:recruitee:personio/api-job-berlin'],
  [
    'https://jobs.smartrecruiters.com/BoschGroup/744000168043448-calibration-engineer',
    'smartrecruiters',
    'job:smartrecruiters:BoschGroup/744000168043448',
  ],
  ['https://tibber.teamtailor.com/jobs/8870404-senior-growth-lead', 'teamtailor', 'job:teamtailor:tibber/8870404'],
  [
    'https://wellfound.com/jobs/4840985-manager-ll-engineering-datadog-agent-sdlc',
    'wellfound',
    'job:wellfound:4840985',
  ],
  ['https://apply.workable.com/huggingface/j/DB4D7C0EC8/', 'workable', 'job:workable:huggingface/DB4D7C0EC8'],
  [
    'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Israel-Yokneam/Engineer_JR2026783',
    'workday',
    'job:workday:nvidia/Engineer_JR2026783',
  ],
  [
    'https://www.ycombinator.com/companies/posthog/jobs/KyvNaIJ-growth-marketer',
    'ycombinator',
    'job:ycombinator:posthog/KyvNaIJ',
  ],
])('routes %s to the %s board', (url, board, key) => {
  expect(classify(url)).toEqual({ source: 'job', key, url, board })
})

test('names every board it routes, and routes a careers page on a company domain to the article reader', () => {
  expect(JOB_BOARDS).toHaveLength(11)
  expect(classify('https://vercel.com/careers/software-engineer-6199608004')?.source).toBe('article')
  expect(classify('https://job-boards.greenhouse.io/planetscale')?.source).toBe('article')
})

test('reads a Greenhouse posting from the Job Board API, with its company, offices, department, and pay, and its logo from the page', async () => {
  const { fetch, requested } = serve({
    'https://boards-api.greenhouse.io/v1/boards/planetscale/jobs/4052805009?pay_transparency=true': () =>
      json('greenhouse-posting.json'),
    'https://job-boards.greenhouse.io/planetscale/jobs/4052805009': () =>
      html(
        '<html><head><meta property="og:image" content="https://cdn.greenhouse.io/logos/planetscale.png"/><title>Solutions Engineer</title></head><body><div id="app"></div></body></html>',
      ),
  })
  const job = await extractJob('https://job-boards.greenhouse.io/planetscale/jobs/4052805009', { fetch })

  expect(job).toMatchObject({
    source: 'job',
    board: 'greenhouse',
    title: 'Solutions Engineer',
    company: 'PlanetScale',
    companyLogoUrl: 'https://cdn.greenhouse.io/logos/planetscale.png',
    locations: ['Remote - EMEA', 'Remote - NA'],
    workplace: 'remote',
    department: 'Sales',
    salary: { text: '$160,000 – $250,000 per year', currency: 'USD', min: 160000, max: 250000, period: 'year' },
    publishedAt: '2025-10-29T19:35:39.000Z',
    canonicalUrl: 'https://job-boards.greenhouse.io/planetscale/jobs/4052805009',
  })
  expect(job.markdown).toStartWith(
    '# Solutions Engineer\n\n- **Company:** PlanetScale\n- **Location:** Remote - EMEA; Remote - NA\n- **Workplace:** Remote\n- **Department:** Sales\n- **Salary:** $160,000 – $250,000 per year\n- **Posted:** 2025-10-29\n\nPlease note',
  )
  expect(job.markdown).not.toContain('&lt;')
  expect(requested).toHaveLength(2)
})

test('reads the pay a posting states only in its text', async () => {
  // No pay ranges, and a range that is not pay before the line about pay. Greenhouse escapes the posting's markup once
  // more.
  const posting = JSON.stringify(
    JSON.parse(await fixture('job/greenhouse-posting.json').text(), (key: string, value: unknown): unknown =>
      key === 'pay_input_ranges'
        ? []
        : key === 'content'
          ? '&lt;p&gt;We raised $100 - $200 million.&lt;/p&gt;' +
            String(value).replace('$250,000 USD', '$250,000 USD annually')
          : value,
    ),
  )
  const { fetch } = serve({
    'https://boards-api.greenhouse.io/v1/boards/planetscale/jobs/4052805009?pay_transparency=true': () =>
      new Response(posting, { headers: { 'content-type': 'application/json' } }),
    'https://job-boards.greenhouse.io/planetscale/jobs/4052805009': () =>
      html(
        '<html><head><meta property="og:image" content="https://cdn.greenhouse.io/logos/planetscale.png"/><title>Solutions Engineer</title></head><body><div id="app"></div></body></html>',
      ),
  })
  const job = await extractJob('https://job-boards.greenhouse.io/planetscale/jobs/4052805009', { fetch })

  expect(job.salary).toEqual({
    text: '$160,000 - $250,000 USD',
    currency: 'USD',
    min: 160000,
    max: 250000,
    period: 'year',
  })
})

test('reads a Lever posting from its API, and the company from the page it declares a JobPosting on', async () => {
  const url = 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd'
  const { fetch } = serve({
    'https://api.lever.co/v0/postings/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd': () => json('lever-posting.json'),
    [url]: () =>
      careersPage({
        '@type': 'JobPosting',
        title: 'Administrative Business Partner',
        description: '<p>Summary.</p>',
        hiringOrganization: {
          '@type': 'Organization',
          name: 'Palantir Technologies',
          logo: 'https://example.org/logo.png',
        },
      }),
  })
  const job = await extractJob(url, { fetch })

  expect(job).toMatchObject({
    board: 'lever',
    title: 'Administrative Business Partner',
    company: 'Palantir Technologies',
    companyLogoUrl: 'https://example.org/logo.png',
    locations: ['Singapore, Singapore'],
    workplace: 'hybrid',
    employment: 'fullTime',
    department: 'Administrative',
    salary: { currency: 'SGD', min: 90000, max: 120000, period: 'year' },
    applyUrl: url + '/apply',
  })
  expect(job.markdown).toContain('### Administrative Business Partner (Foundry)\n\n- Provide administrative support')
  expect(job.markdown).not.toContain('Summary.')
  expect(job.markdown).not.toContain('\\\n')
})

test('reads a Workable posting and names the company from its account', async () => {
  const { fetch } = serve({
    'https://apply.workable.com/api/v2/accounts/huggingface/jobs/DB4D7C0EC8': () => json('workable-job.json'),
    'https://apply.workable.com/api/v1/accounts/huggingface': () => json('workable-account.json'),
  })
  const job = await extractJob('https://apply.workable.com/huggingface/j/DB4D7C0EC8/', { fetch })

  expect(job).toMatchObject({
    board: 'workable',
    company: 'Hugging Face',
    locations: ['France'],
    workplace: 'remote',
    employment: 'fullTime',
    department: 'Product',
    applyUrl: 'https://apply.workable.com/huggingface/j/DB4D7C0EC8/apply/',
  })
  expect(job.markdown).toContain('\n\n## Requirements\n\n')
  expect(job.markdown).toContain('\n\n## Benefits\n\n')
})

test('reads a SmartRecruiters posting as its titled sections', async () => {
  const { fetch } = serve({
    'https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168043448': () =>
      json('smartrecruiters-posting.json'),
  })
  const job = await extractJob('https://jobs.smartrecruiters.com/BoschGroup/744000168043448', { fetch })

  expect(job).toMatchObject({
    board: 'smartrecruiters',
    company: 'Bosch Group',
    locations: ['bangalore, India'],
    workplace: 'onSite',
    employment: 'fullTime',
    department: 'Engineering',
  })
  expect(job.markdown).toContain('\n\n## Company Description\n\n**Bosch Global Software Technologies')
  expect(job.markdown).toContain('\n\n## Qualifications\n\n')
})

test('reads a Recruitee offer, with its workplace flag and salary', async () => {
  const { fetch } = serve({
    'https://personio.recruitee.com/api/offers/api-job-berlin-musterstr-1-10111': () => json('recruitee-offer.json'),
  })
  const job = await extractJob('https://personio.recruitee.com/o/api-job-berlin-musterstr-1-10111', { fetch })

  expect(job).toMatchObject({
    board: 'recruitee',
    company: 'FD Sandbox',
    locations: ['Berlin, Deutschland'],
    workplace: 'hybrid',
    employment: 'fullTime',
    salary: { text: '€60,000 – €75,000 per year', currency: 'EUR', min: 60000, max: 75000, period: 'year' },
    publishedAt: '2025-01-02T14:22:42.000Z',
  })
})

test('reads a Wellfound posting from its page: the text, and the pay, places and policy it shows', async () => {
  const url = 'https://wellfound.com/jobs/4840985-manager-ll-engineering-datadog-agent-sdlc'
  const page =
    '<html><head><title>Manager, Engineering at Datadog • Boston | Wellfound</title>' +
    '<meta property="og:title" content="Manager, Engineering at Datadog • New York City • Boston">' +
    '<meta property="og:image" content="https://photos.wellfound.com/datadog.jpg"></head><body>' +
    '<div><h1 class="inline">Manager, Engineering</h1><ul><li>$244k – $305k</li><li><span>|</span>' +
    '<div><a href="/location/boston">Boston</a><span> • </span></div><div><a href="/location/new-york-city-ny">New York City</a></div></li>' +
    '<li><span>|</span>Full Time</li></ul></div>' +
    '<div><span class="text-md font-semibold">Remote Work Policy</span><p>In office<!-- --> - WFH flexibility</p></div>' +
    '<div><h2>About the job</h2><div id="job-description"><p>' +
    rope +
    '</p><ul><li>Lead the teams</li></ul></div></div>' +
    '</body></html>'
  const job = await extractJob(url, { fetch: serve({ [url]: () => html(page) }).fetch })

  expect(job).toMatchObject({
    board: 'wellfound',
    title: 'Manager, Engineering',
    company: 'Datadog',
    companyLogoUrl: 'https://photos.wellfound.com/datadog.jpg',
    locations: ['Boston', 'New York City'],
    workplace: 'onSite',
    employment: 'fullTime',
    salary: { text: '$244k – $305k', currency: 'USD', min: 244000, max: 305000 },
  })
  expect(job.markdown).toEndWith(
    'A rope keeps a document as a tree of short strings, so an edit in the middle of a long file touches a few nodes and not the whole text.\n\n- Lead the teams\n',
  )
})

test('reads an Ashby posting from the JobPosting its page declares', async () => {
  const url = 'https://jobs.ashbyhq.com/black-forest-labs/b43721bf-db43-4741-a9b7-1c8363e2931d'
  const job = await extractJob(url, {
    fetch: serve({ [url]: async () => html(await fixture('article/ashby-job-posting.html').text()) }).fetch,
  })

  expect(job).toMatchObject({
    board: 'ashby',
    title: 'Member of Technical Staff - Post Training',
    company: 'Black Forest Labs',
    locations: ['Freiburg, Baden-Württemberg, Germany'],
    employment: 'fullTime',
    publishedAt: '2026-04-20',
  })
  expect(job.markdown).toContain('\n\n## About Black Forest Labs\n\n')
})

test('reads a Gem posting from the description its page declares', async () => {
  const url = 'https://jobs.gem.com/mimicrobotics-com/am9icG9zdDq1RiGgW4veff_Dl5151Em2'
  const job = await extractJob(url, {
    fetch: serve({ [url]: async () => html(await fixture('article/gem-job-posting.html').text()) }).fetch,
  })

  expect(job).toMatchObject({
    board: 'gem',
    title: 'Software Engineer - AI Infrastructure',
    companyLogoUrl: 'https://usercontent.zscdn.net/assets/8479ce2541d948f7f9d081b894cad605-1746023557.png',
    locations: [],
  })
  expect(job.markdown).toContain('\n\n## Requirements\n\n- Strong software engineering fundamentals')
})

test('reads a careers page on any domain that declares a JobPosting, with its pay, places and closing date', async () => {
  const url = 'https://example.com/careers/compiler-engineer'
  const job = await extractJob(url, {
    fetch: serve({
      [url]: () =>
        careersPage({
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'JobPosting',
              title: 'Compiler Engineer',
              description: 'About the team\n' + rope.repeat(3) + '\n• Rust\n• LLVM',
              datePosted: '2026-12-11T08:26:51+01:00',
              validThrough: '2027-01-31',
              employmentType: ['CONTRACTOR'],
              jobLocationType: 'TELECOMMUTE',
              applicantLocationRequirements: [{ '@type': 'Country', name: 'Germany' }, 'Italy'],
              hiringOrganization: 'Example Labs',
              baseSalary: {
                '@type': 'MonetaryAmount',
                currency: 'EUR',
                value: { minValue: '90000', maxValue: 110000, unitText: 'YEAR' },
              },
            },
          ],
        }),
    }).fetch,
  })

  expect(job).toMatchObject({
    source: 'job',
    title: 'Compiler Engineer',
    company: 'Example Labs',
    locations: ['Germany', 'Italy'],
    workplace: 'remote',
    employment: 'contract',
    salary: { text: '€90,000 – €110,000 per year', currency: 'EUR', min: 90000, max: 110000, period: 'year' },
    publishedAt: '2026-12-11T07:26:51.000Z',
    validThrough: '2027-01-31',
  })
  expect(job).not.toHaveProperty('board')
  expect(job.markdown).toContain('\n\n## About the team\n\nA rope keeps')
  expect(job.markdown).toContain('- Rust\n- LLVM')
})

test('reads a plain-text JobPosting description as paragraphs, as Workday writes it', async () => {
  const url = 'https://nvidia.wd5.myworkdayjobs.com/en-US/External/job/Santa-Clara/Engineer_JR1'
  const job = await extractJob(url, {
    fetch: serve({
      [url]: () =>
        careersPage({
          '@type': 'JobPosting',
          title: 'Engineer',
          description: rope + '\n\n' + rope,
          hiringOrganization: { name: 'NVIDIA' },
        }),
    }).fetch,
  })

  expect(job.board).toBe('workday')
  expect(job.markdown).toEndWith(rope.trim() + '\n\n' + rope.trim() + '\n')
})

test('refuses a page that declares no job posting, even one with a long description', async () => {
  const url = 'https://example.com/blog/ropes'
  const error = await extractJob(url, {
    fetch: serve({
      [url]: () =>
        html('<html><head><meta name="description" content="' + rope.repeat(20) + '"></head><body></body></html>'),
    }).fetch,
  }).catch((failure: unknown) => failure)

  expect(error).toBeInstanceOf(JobError)
  expect(error).toMatchObject({ code: 'invalidDocument' })
  expect(await extractJob('ftp://example.com/job').catch((failure: unknown) => failure)).toMatchObject({
    code: 'invalidUrl',
  })
})

test('reports a removed posting as unavailable', async () => {
  const error = await extractJob('https://job-boards.greenhouse.io/planetscale/jobs/1', {
    fetch: async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }),
  }).catch((failure: unknown) => failure)

  expect(error).toMatchObject({ code: 'unavailable', moduleName: 'ritaglio/job' })
})

test('extract routes a board URL to the job reader, and a careers page keeps its job facts as an article', async () => {
  const { fetch } = serve({
    'https://boards-api.greenhouse.io/v1/boards/planetscale/jobs/4052805009?pay_transparency=true': () =>
      json('greenhouse-posting.json'),
    'https://job-boards.greenhouse.io/planetscale/jobs/4052805009': () =>
      html(
        '<html><head><meta property="og:image" content="https://cdn.greenhouse.io/logos/planetscale.png"/><title>Solutions Engineer</title></head><body><div id="app"></div></body></html>',
      ),
    'https://example.com/careers/1': () =>
      careersPage({
        '@type': 'JobPosting',
        title: 'Compiler Engineer',
        description: '<p>' + rope.repeat(3) + '</p>',
        hiringOrganization: { name: 'Example Labs' },
      }),
  })
  const board = await extract('https://job-boards.greenhouse.io/planetscale/jobs/4052805009', { fetch })
  const careers = await extractArticle('https://example.com/careers/1', { fetch, feed: 'off' })

  expect(board.source).toBe('job')
  expect(careers).toMatchObject({
    bodyFrom: 'declared',
    authors: ['Example Labs'],
    job: { company: 'Example Labs', locations: [] },
  })
})
