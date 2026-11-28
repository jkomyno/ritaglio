import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code an `ArxivError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const ARXIV_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/arxiv'] = ERROR_CODES['ritaglio/arxiv']

export type ArxivErrorCode = (typeof ARXIV_ERROR_CODES)[number]

/** Thrown by `extractArxiv` with a code from {@link ARXIV_ERROR_CODES}. */
export class ArxivError extends RitaglioError<'ritaglio/arxiv'> {
  readonly moduleName = 'ritaglio/arxiv'
  override name = 'ArxivError'
}
