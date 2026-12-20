---
'ritaglio': minor
---

`ritaglio/article` now reads job postings from the text their pages declare, and sets `bodyFrom` to the new value `'declared'` when it does. A schema.org `JobPosting` in the page's JSON-LD replaces the page body when it is at least half as long, so an Ashby posting that JavaScript draws no longer throws `invalidDocument`, and a Vercel posting loses its header and application form. A description of at least 200 words replaces a page body under 320 Markdown characters, as on Gem. A `JobPosting` gives `datePosted` as `publishedAt` and its hiring organization as the author when the page names none. A Greenhouse posting is read from its job description, without the job header and the application form.
