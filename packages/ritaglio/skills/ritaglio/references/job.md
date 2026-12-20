# `ritaglio/job`

`extractJob(url, options)` reads a job posting: its text as Markdown, and what it states about the job as fields. `extract` uses it for posting URLs on the boards in `JOB_BOARDS`: Ashby, Gem, Greenhouse, Lever, Recruitee, SmartRecruiters, Teamtailor, Wellfound, Workable, Workday, and Y Combinator.

Fields beyond the shared ones: `board` (absent for a careers page), `company`, `companyLogoUrl`, `locations` (always an array), `workplace` (`'onSite'`, `'hybrid'`, or `'remote'`), `employment` (`'fullTime'`, `'partTime'`, `'contract'`, `'temporary'`, or `'internship'`), `department`, `salary` (`text`, and `currency`, `min`, `max`, `period` when stated), `publishedAt`, `validThrough`, and `applyUrl`. A field the posting does not state is absent.

- Call `extractJob` directly for a company's own careers page, such as `vercel.com/careers/...`. Its URL does not say it is a job, so `extract` sends it to the article reader, whose result has the same facts under `job`.
- A careers page must declare a schema.org `JobPosting`, or `extractJob` throws `invalidDocument`.
- `markdown` opens with the title and a list of the facts, so a reader of the text alone sees them.
- `publishedAt` and `validThrough` are ISO 8601: a calendar date stays a date, and a timestamp is in UTC.
- `salary` comes from the board, or else from a line of the text about pay, such as "Base salary range: $160,000 - $250,000 USD". `workplace` comes from the board, or else from a place such as `Remote - EMEA`.
- `company` is the board's name for the employer. Workday names the legal entity, such as a subsidiary.
- A removed posting throws `unavailable`.
