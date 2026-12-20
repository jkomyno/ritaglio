import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code a `JobError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const JOB_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/job'] = ERROR_CODES['ritaglio/job']

export type JobErrorCode = (typeof JOB_ERROR_CODES)[number]

/** Thrown by `extractJob` with a code from {@link JOB_ERROR_CODES}. */
export class JobError extends RitaglioError<'ritaglio/job'> {
  readonly moduleName = 'ritaglio/job'
  override name = 'JobError'
}
