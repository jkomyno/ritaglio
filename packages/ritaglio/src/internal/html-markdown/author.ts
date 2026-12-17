import { parseDocument } from 'htmlparser2'
import { renderContent } from './render'

import type { HtmlRenderer } from '../author-markdown'

/** Renders the HTML in an author's Markdown, such as centered logos and benchmark tables, as images and GFM tables. */
export const renderAuthorHtml: HtmlRenderer = (html, { linkBase, imageBase }) =>
  renderContent(parseDocument(html).children, linkBase, linkBase, '', imageBase)
