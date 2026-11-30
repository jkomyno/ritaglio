import { ERROR_CODES, RitaglioError } from '../errors'

import type { ErrorCodeTable } from '../errors'
import type { ExtractionEnvelope } from '../internal/extraction'
import type { SourceId } from '../internal/options'

/** One reason a document failed the caller's schema, in the Standard Schema v1 shape. */
export interface SchemaIssue {
  readonly message: string
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined
}

type SchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly SchemaIssue[] }

/** The parts of Standard Schema v1 used to decode a document. */
export interface ExtractionSchema<Output> {
  readonly '~standard': {
    readonly version: 1
    readonly validate: (value: unknown) => SchemaResult<Output> | Promise<SchemaResult<Output>>
  }
}

/** Every code a `SchemaError` can carry. It is only `invalidDocument`. */
export const SCHEMA_ERROR_CODES: ErrorCodeTable['ritaglio/schema'] = ERROR_CODES['ritaglio/schema']

export type SchemaErrorCode = (typeof SCHEMA_ERROR_CODES)[number]

/** Thrown when an extracted document does not match the schema the caller supplied. `issues` lists what failed. */
export class SchemaError extends RitaglioError<'ritaglio/schema'> {
  readonly moduleName = 'ritaglio/schema'
  override name = 'SchemaError'
  readonly issues: readonly SchemaIssue[]

  constructor(issues: readonly SchemaIssue[]) {
    super('invalidDocument', 'The extracted document does not match the supplied schema.')
    this.issues = issues
  }
}

/** Decodes an extracted document with a caller-provided Standard Schema, returning its typed output. */
export async function parseExtraction<Output>(
  schema: ExtractionSchema<Output>,
  extraction: ExtractionEnvelope<SourceId> | PromiseLike<ExtractionEnvelope<SourceId>>,
): Promise<Output> {
  const document = await extraction
  const result = await schema['~standard'].validate(document)

  if (result.issues) {
    throw new SchemaError(result.issues)
  }

  return result.value
}
