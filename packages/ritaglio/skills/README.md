# Distributable skills

The npm package includes the `ritaglio` skill for agents that use the library. Its frontmatter has `name` and `description`. [Agent Skills specification](https://agentskills.io/specification)

Agents changing the library use `.agents/skills/` at the repository root.

The skill documents the extractor imports, citation fields, and error codes. [Ritaglio skill](./ritaglio)

`__tests__/unit/skill.test.ts` checks the skill's imports, functions, and error codes against the package exports. `__tests__/unit/docs.test.ts` type-checks the TypeScript examples.
