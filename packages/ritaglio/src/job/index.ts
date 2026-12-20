import { runExtraction, type Source } from '../internal/request'
import { webUrl } from '../internal/url'
import { BOARD_READERS } from './boards/index'
import { JobError } from './error'
import { declaredPosting, page } from './readers'
import { jobExtraction, type JobExtraction } from './render'
import { matchBoard } from './url'

import type { CommonOptions } from '../internal/options'

export { JobError, JOB_ERROR_CODES, type JobErrorCode } from './error'
export { JOB_BOARDS, type JobBoard } from './url'
export type { JobExtraction } from './render'
export type { JobEmployment, JobFacts, JobSalary, JobSalaryPeriod, JobWorkplace } from '../internal/job-facts'

export interface ExtractJobOptions extends CommonOptions {}

const BOARD: Source = { name: 'The job board', error: JobError }

/** A company's own careers page counts only when it declares a `JobPosting`. */
const CAREERS_PAGE = page(declaredPosting)

/**
 * Extracts a job posting as Markdown, with the company, places, workplace, contract, pay, and dates as fields.
 *
 * A posting on a board in `JOB_BOARDS` is read from the board's public API when it has one, and else from the
 * posting's page. Any other URL is read as a company's careers page, which must declare a schema.org `JobPosting`.
 *
 * @throws {JobError} With a code from `JOB_ERROR_CODES`: `invalidUrl` before any request, `invalidDocument` for a
 * page that declares no job posting, or a shared transport code.
 */
export async function extractJob(input: string, options: ExtractJobOptions = {}): Promise<JobExtraction> {
  const url = webUrl(input)

  if (!url) {
    throw new JobError('invalidUrl', 'Expected an absolute HTTP or HTTPS job posting URL.')
  }

  const match = matchBoard(url)
  const read = match ? BOARD_READERS[match.board] : CAREERS_PAGE

  return runExtraction(BOARD, options, async (session) =>
    jobExtraction(await read({ session, url, groups: match?.groups ?? {} }), url, match?.board),
  )
}
