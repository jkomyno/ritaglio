---
name: testing
description: Write or debug Bun tests for public extraction behavior.
---

Import from `bun:test`. Assert observable Markdown, post identity, media URLs, and typed failures through the public subpath. Inject fetch and use small synthetic responses for normal tests. Run `bun run test` offline, `bun run test:node` after `bun run build` to check the build on Node.js, and `bun run test:live` to check the public services.
