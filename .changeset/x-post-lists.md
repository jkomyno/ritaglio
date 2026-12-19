---
'ritaglio': patch
---

`ritaglio/x` now renders a post's bulleted and numbered lines as list items, as `unorderedListItem` and `orderedListItem` blocks and as a Markdown list, instead of one paragraph with escaped markers. A numbered line becomes a list item only when the count starts at 1 and goes up by one.
