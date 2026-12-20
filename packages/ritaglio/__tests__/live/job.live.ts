import { expect, test } from 'bun:test'
import { extractJob, type JobBoard } from 'ritaglio/job'

// Postings close. Replace a URL that throws `unavailable` with a current posting on the same board.
test.each<[JobBoard | undefined, string, string | undefined]>([
  ['ashby', 'https://jobs.ashbyhq.com/black-forest-labs/1a181e7a-b591-40b3-a81e-d5791d6dc017', 'Black Forest Labs'],
  // Gem's page states no company.
  ['gem', 'https://jobs.gem.com/mimicrobotics-com/am9icG9zdDq1RiGgW4veff_Dl5151Em2', undefined],
  ['greenhouse', 'https://job-boards.greenhouse.io/planetscale/jobs/4052805009', 'PlanetScale'],
  ['greenhouse', 'https://job-boards.greenhouse.io/cloudflare/jobs/8476086?gh_jid=8476086', 'Cloudflare'],
  ['lever', 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd', 'Palantir Technologies'],
  ['smartrecruiters', 'https://jobs.smartrecruiters.com/BoschGroup/744000168043448', 'Bosch Group'],
  ['wellfound', 'https://wellfound.com/jobs/4840985-manager-ll-engineering-datadog-agent-sdlc', 'Datadog'],
  ['workable', 'https://apply.workable.com/huggingface/j/DB4D7C0EC8/', 'Hugging Face'],
  ['ycombinator', 'https://www.ycombinator.com/companies/posthog/jobs/KyvNaIJ-growth-marketer', 'PostHog'],
  [undefined, 'https://vercel.com/careers/software-engineer-agentic-infrastructure-6199608004', 'Vercel'],
  [undefined, 'https://jobs.tibber.com/jobs/8870404-senior-growth-strategy-ai-gtm-lead', 'Tibber'],
])(
  'reads a %s posting from %s',
  async (board, url, company) => {
    const job = await extractJob(url)

    expect(job.board).toBe(board)
    expect(job.company).toBe(company)
    expect(job.markdown.length).toBeGreaterThan(1000)
  },
  30_000,
)
