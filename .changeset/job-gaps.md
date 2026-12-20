---
'ritaglio': patch
---

`ritaglio/job` fills more of a posting's facts. Gem and Greenhouse postings get `companyLogoUrl` from the page's preview image. A posting whose board states no pay takes `salary` from a line of its text about pay, such as "Base salary range: $160,000 - $250,000 USD", and one whose board states no workplace takes `workplace` from a place such as "Remote - EMEA". The `Posted` and `Closes` lines of `markdown` show the date alone.
