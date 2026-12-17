---
'ritaglio': minor
---

`ArticleError` has a new `page` field with the page's `title`, `description`, and `thumbnailUrl`. It is set when a request is refused with HTTP 401, 402, or 403 and the response still declares Open Graph or Twitter card tags, and when a page has no readable body. A caller can label a paywalled link without a second request. `error.toJSON()` includes `page` when it is set.
