import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code a `HuggingFaceError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const HUGGINGFACE_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/huggingface'] = ERROR_CODES['ritaglio/huggingface']

export type HuggingFaceErrorCode = (typeof HUGGINGFACE_ERROR_CODES)[number]

/** Thrown by `extractHuggingFace` with a code from {@link HUGGINGFACE_ERROR_CODES}. */
export class HuggingFaceError extends RitaglioError<'ritaglio/huggingface'> {
  readonly moduleName = 'ritaglio/huggingface'
  override name = 'HuggingFaceError'
}
