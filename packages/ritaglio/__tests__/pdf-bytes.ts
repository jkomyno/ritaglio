/** What a PDF says about itself in its information dictionary. */
export interface PdfInfo {
  title?: string
  author?: string
  /** A PDF date, such as `D:20241203101500+01'00'`. */
  creationDate?: string
}

/**
 * A PDF with one page per entry, each holding one line of text. An empty entry is a page without text. `info` adds
 * an information dictionary.
 */
export function pdfBytes(pages: string[], info: PdfInfo = {}): Uint8Array<ArrayBuffer> {
  const font = '<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>'
  const kids = pages.map((_page, index) => 3 + index * 2 + ' 0 R').join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>',
  ]

  for (const [index, text] of pages.entries()) {
    const stream = text ? 'BT /F1 12 Tf 72 720 Td (' + text + ') Tj ET' : ''

    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' +
        (4 + index * 2) +
        ' 0 R /Resources ' +
        font +
        ' >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    )
  }

  const entries = [
    info.title && '/Title (' + info.title + ')',
    info.author && '/Author (' + info.author + ')',
    info.creationDate && '/CreationDate (' + info.creationDate + ')',
  ].filter(Boolean)

  if (entries.length > 0) {
    objects.push('<< ' + entries.join(' ') + ' >>')
  }

  let file = '%PDF-1.4\n'
  const offsets: number[] = []

  for (const [index, object] of objects.entries()) {
    offsets.push(file.length)
    file += index + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }

  const xref = file.length
  const trailer =
    '/Size ' + (objects.length + 1) + ' /Root 1 0 R' + (entries.length > 0 ? ' /Info ' + objects.length + ' 0 R' : '')

  file += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n'
  file += offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  file += 'trailer\n<< ' + trailer + ' >>\nstartxref\n' + xref + '\n%%EOF\n'

  return new TextEncoder().encode(file)
}
