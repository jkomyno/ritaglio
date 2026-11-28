import { EXTRACTION_ERROR_CODES, RitaglioError } from '../errors'

/** Every code an `HuggingFaceError` can carry. This source adds none to the shared {@link EXTRACTION_ERROR_CODES}. */
export const HUGGINGFACE_ERROR_CODES: typeof EXTRACTION_ERROR_CODES = EXTRACTION_ERROR_CODES

export type HuggingFaceErrorCode = (typeof HUGGINGFACE_ERROR_CODES)[number]

/** Thrown by `extractHuggingFace` with a code from {@link HUGGINGFACE_ERROR_CODES}. */
export class HuggingFaceError extends RitaglioError {
  readonly moduleName = 'ritaglio/huggingface'
  override name = 'HuggingFaceError'
}
