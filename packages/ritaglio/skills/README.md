# Distributable skills

Skills in this directory are for agents in **other** repositories that use `ritaglio`. They follow the [Agent Skills](https://agentskills.io/specification) format, with `name` and `description` frontmatter only, and ship inside the npm package.

`.agents/skills/` at the repository root is for agents changing Ritaglio itself. Keep the two audiences apart.

| Skill                    | Answers                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------- |
| [`ritaglio`](./ritaglio) | Which Ritaglio import reads this URL, which fields to use, and how to handle failures? |

`__tests__/unit/skill.test.ts` fails when the skill's imports, functions, or error codes drift from the package's exports.
