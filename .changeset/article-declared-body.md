---
'ritaglio': minor
---

`ritaglio/article` now reads pages whose body JavaScript draws, such as Ashby and Gem job postings, from the text they declare. When the page body is under 320 Markdown characters, it renders a schema.org `JobPosting` from the page's JSON-LD, or a description of at least 200 words, and sets `bodyFrom` to the new value `'declared'`. A `JobPosting` gives the title, `datePosted` as `publishedAt`, and its hiring organization as the author when the page names none. Such pages used to throw `invalidDocument`.
