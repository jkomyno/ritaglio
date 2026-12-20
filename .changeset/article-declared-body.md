---
'ritaglio': minor
---

New `ritaglio/job` subpath. `extractJob(url)` reads a job posting as Markdown, with `company`, `companyLogoUrl`, `locations`, `workplace`, `employment`, `department`, `salary`, `publishedAt`, `validThrough`, and `applyUrl` as fields. It reads Greenhouse, Lever, Recruitee, SmartRecruiters, and Workable through their public APIs, and Ashby, Gem, Teamtailor, Wellfound, Workday, and Y Combinator postings from their pages. Any other URL is read as a careers page that declares a schema.org `JobPosting`. `extract` and `classify` route posting URLs on those boards to the new `job` source.

`ritaglio/article` now reads pages whose body JavaScript draws from the text they declare, and sets `bodyFrom` to the new value `'declared'` when it does. A `JobPosting` in the page's JSON-LD replaces the page body when it is at least half as long, and a description of at least 200 words replaces a body under 320 Markdown characters. Such pages used to throw `invalidDocument`. A page that declares a `JobPosting` also returns its facts under `job`, and its hiring organization as the author when the page names none. A Greenhouse posting page is read from its job description, without the job header and the application form.

Every source now drops emphasis that covers a whole heading, so `<h2><strong>About</strong></h2>` renders as `## About`.
