# Skill versions: specification

Status: implemented · Date: 2026-12-06 · Builds on [`../skills/spec.md`](../skills/spec.md) (R1.3)

## 1. Goal

Every save that changes a skill's body already writes a `skill_versions` row
(skills spec R1.3). The **Versions** tab of the skill editor makes that history
visible: what changed in each version, how a version differs from the current
body, and a way to go back to it. Snapshots keep eval runs reproducible against
the exact text they scored.

User stories. As a user I can:

1. see every version of a skill, newest first, with its number, change note and
   date, and which one is current;
2. write a short change note when I save a body edit;
3. see a line diff between any earlier version and the current body;
4. restore an earlier version.

## 2. Surfaces

| # | Where | What |
|---|---|---|
| V1 | `server/src/modules/skills` | `GET /skills/:id/versions`, `POST /skills/:id/versions/:version/restore`, `version_note` on PUT |
| V2 | Skill editor, tab **Versions** (`/skills/:id?tab=versions`) | "Version history · N versions"; one row per version: `vN`, note, date, Current badge or Diff / Restore |
| V3 | Config tab | "Change note" input shown while the body has unsaved edits |

The tab is hidden while creating a new skill (nothing to version yet).

## 3. Requirements

### R1 API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/skills/:id/versions` | none | `SkillVersion[]`, newest first |
| POST | `/skills/:id/versions/:version/restore` | none | `SkillListItem` |
| PUT | `/skills/:id` | `SkillPatch` + `version_note?` | `SkillListItem` |

`SkillVersion = { version, body, note | null, restored_from | null, created_at }`.

- R1.1 Both new routes are workspace-scoped through the parent skill; an unknown
  skill or version → 404.
- R1.2 `version_note` (trimmed, at most 200 chars, empty → null) is stored on the
  snapshot that the same PUT creates. A PUT that does not change the body ignores it.
- R1.3 Restore never rewrites history. It saves the old body as a new version
  (`current + 1`) with `restored_from = N`, like any body edit. Restoring a body
  equal to the current one changes nothing and returns the skill as is.
- R1.4 Version 1 written by create has `note = null`; the UI shows "Initial version".

### R2 Versions tab

- R2.1 Rows newest first. The row whose number equals `skill.version` has a
  Current badge; every other row has **Diff** and **Restore**.
- R2.2 Note text: the note; else "Restored from vN" when `restored_from` is set;
  else "Initial version" for v1; else "Body updated".
- R2.3 **Diff** toggles an inline line diff of that version against the current
  body (removed lines red `-`, added lines green `+`, unchanged grey). The diff is
  computed in the client (LCS over lines); identical bodies show "No differences".
- R2.4 **Restore** is disabled while the Config tab has unsaved edits (they would
  be lost); a hint says so. After a restore the editor's draft is reset to the
  restored skill and a toast shows the new version.
- R2.5 Loading, error and empty states; strings in `client/messages/en/skills.json`.

## 4. Decisions

- D1 Two nullable columns on `skill_versions`: `note` and `restored_from`, so the
  UI can localize "Restored from vN" instead of storing English text.
- D2 Diff in the client: bodies are at most 20 000 chars, both sides are already
  loaded, and no new dependency is needed.
- D3 Diff compares against the current body (the question before a restore is
  "what would change"), not against the previous version.

## 5. Out of scope

Diffing two arbitrary versions, editing or deleting old versions, versioning of
name / description / type, the Context, Evals and Stats tabs, "Run on evals".
