import { EXTRACTION_ERROR_CODES, RitaglioError } from '../errors'

/** Every code an `ArxivError` can carry. This source adds none to the shared {@link EXTRACTION_ERROR_CODES}. */
export const ARXIV_ERROR_CODES: typeof EXTRACTION_ERROR_CODES = EXTRACTION_ERROR_CODES

export type ArxivErrorCode = (typeof ARXIV_ERROR_CODES)[number]

/** Thrown by `extractArxiv` with a code from {@link ARXIV_ERROR_CODES}. */
export class ArxivError extends RitaglioError {
  readonly moduleName = 'ritaglio/arxiv'
  override name = 'ArxivError'
}
