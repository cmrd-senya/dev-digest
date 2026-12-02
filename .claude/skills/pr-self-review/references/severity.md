| Severity | Meaning | Blocks the PR |
|---|---|---|
| `critical` | A broken rule from the root `CLAUDE.md` (untrusted PR content in a prompt without `wrapUntrusted()`, grounding bypassed, a looser host/origin guard or CORS allowlist, side effects in `reviewer-core`, a test calling a real LLM/GitHub/git remote, an edited migration); an exploitable security hole; data loss or corruption; a crash of the API process or of a whole page; an import that breaks the onion rings | yes |
| `major` | A real bug in an edge case; a clear violation of a skill rule with a visible cost (wrong results, a leak, a flaky test, much harder change later); new logic without a test | no |
| `minor` | Structure or style that goes against a skill rule but works | no |
| `nit` | Taste | no |

Choose `critical` only when its definition clearly holds and you can point at the line
that causes it. When unsure between two levels, choose the lower one: a false
`critical` stops the author's work.
