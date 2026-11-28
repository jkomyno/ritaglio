import type { SourceId } from './options'

/** The fields every result has, whatever its source. */
export interface ExtractionEnvelope<S extends SourceId> {
  /** The source that produced the result. The discriminant of `Extraction`. */
  source: S
  /** Version of the result shape. Bumped on any incompatible change to any result type, never on additions. */
  schemaVersion: 1
  /** The document's public page, not pinned to a version or commit. */
  canonicalUrl: string
  /** The most stable URL to cite: pinned to a version or commit when the provider offers one. */
  citationUrl: string
  /** Never empty. */
  title: string
  /**
   * Readable Markdown. Outside code spans and blocks, every link and image destination is absolute http(s) without
   * credentials, and the only raw HTML is `<br>` in table cells, `<em>` and `</em>` where X italic and bold overlap,
   * and HTML comments (Ritaglio writes only `<!---->`, in arXiv Markdown).
   */
  markdown: string
  /**
   * Unique http(s) hyperlink destinations from the content, in first-appearance order. Excludes images and the
   * provenance links Ritaglio adds.
   */
  links: string[]
  /** Unique http(s) image destinations embedded in `markdown`, in first-appearance order. */
  images: string[]
}
