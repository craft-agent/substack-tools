# Tools and skills

Every tool the package registers, by toolset. Each toolset comes with a skill
that tells an agent how to use its tools;
[`settings.md`](settings.md#skills-and-toolsets) says which skills each harness
registers.

<!-- example -->

## Notes (`notes`)

An example toolset: Markdown notes in the working tree's `notes/` folder,
shown to make every part of the tool contract visible with no outside program.

| Tool                  | What it does                                                | Class |
| --------------------- | ----------------------------------------------------------- | ----- |
| `example_note_read`   | `view` one note, or `list` the notes with their sizes       | read  |
| `example_note_create` | create `notes/<name>.md`; never overwrites an existing note | add   |

The skill is [`example-notes`](../skills/example-notes/SKILL.md), shown as
`agent-tool-starter:example-notes` in Claude Code and
`agent-tool-starter:notes` in Hermes. A write names the note's absolute path
as its target, so an "always" answer covers that note only.

<!-- /example -->

## Grants (`grants`)

Off by default. Delegates bounded writes for jobs where no person can answer;
see [Writes no one is there to approve](permissions.md#writes-no-one-is-there-to-approve).

| Tool                   | What it does                                             | Class          |
| ---------------------- | -------------------------------------------------------- | -------------- |
| `example_grant_create` | ask a person to delegate one tool's writes within limits | administrative |
| `example_grant_read`   | list grants and their use, or read the usage log         | read           |
| `example_grant_revoke` | remove a grant so no more calls run under it             | overwrite      |
