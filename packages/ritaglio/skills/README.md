# Distributable skills

Skills in this directory are for agents in **other** repositories that use `ritaglio`. They follow the [Agent Skills](https://agentskills.io/specification) format, with `name` and `description` frontmatter only, and ship inside the npm package.

`.agents/skills/` at the repository root is for agents changing Ritaglio itself. Keep the two audiences apart.

| Skill                    | Answers                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| [`ritaglio`](./ritaglio) | How to read a URL with `extract`, which fields to use and cite, and what to do for each error code? |

`__tests__/unit/skill.test.ts` fails when the skill's imports, functions, or error codes drift from the package's exports. `__tests__/unit/docs.test.ts` type-checks the skill's TypeScript samples against the public API.
