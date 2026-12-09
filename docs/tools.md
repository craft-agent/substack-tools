# Tools and skills

Every tool the package registers, by toolset. Each toolset comes with a skill
that tells an agent how to use its tools;
[`settings.md`](settings.md#skills-and-toolsets) says which skills each harness
registers.

## Account (`account`)

On by default. Reports each account set up from local state alone: it never
contacts Substack and returns nothing of the cookies.

| Tool                    | What it does                                                                                                                                                                                 | Class |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `substack_account_read` | report each account's cookies, remembered refusal, rate limit, usage, writes whose outcome is unknown (each with its tool, its publication, or null for a Note, and its draft) and next step | read  |

## Posts (`posts`)

On by default. Reads the posts of any publication as the signed-in account,
paged: each page is one read counted against the account's pacing.

| Tool                 | What it does                                                                                                                                    | Class |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `substack_post_read` | list a publication's posts, newest first, or search them (`archive`); read one post's text and links as far as the account may read it (`view`) | read  |

## Inbox (`inbox`)

On by default. Reads the posts of the publications the account subscribes to,
in Substack's own order, paged: each page is one read counted against the
account's pacing.

| Tool                  | What it does                                                                            | Class |
| --------------------- | --------------------------------------------------------------------------------------- | ----- |
| `substack_inbox_read` | read one page of the account's inbox, with the name and host of each post's publication | read  |

## Publication (`publication`)

On by default. Reads the account's own publication, its primary one or the one
named, which the account must be admin of: its published posts with their
numbers, paged, and the publication's own numbers. Each call is one read
counted against the account's pacing, however many requests it takes.

| Tool                        | What it does                                                                                                                       | Class |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `substack_publication_read` | list the account's published posts, newest first, with each post's numbers (`published`); read the publication's numbers (`stats`) | read  |

## Drafts (`drafts`)

On by default. Reads the drafts of the account's own publication, its primary
one or the one named, which the account must be admin of, a draft's body as
Markdown with its `revision`, a hash of the draft's state that a change to it
must name, and Substack's own pre-publish checks of one draft. It writes
nothing. Each call is one read counted against the account's pacing, however
many requests it takes.

| Tool                  | What it does                                                                                                                                                                                                | Class |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `substack_draft_read` | list the account's drafts, paged (`list`); read one draft with its body as Markdown and its `revision` (`view`); read Substack's pre-publish checks of one draft, `errors` and `suggestions` (`prepublish`) | read  |

## Publishing (`publishing`)

On by default; `read_only` leaves it out. Writes to the account's own
publication, its primary one or the one named, which the account must be admin
of. Every call asks the person first, shows what it carries, and counts as one
write against the account's daily cap. Nothing is retried: a write that may
have reached Substack fails as `uncertain`, and is not repeated before a person
has looked.

| Tool                        | What it does                                                                                                                                                                                                                                                                                                                                                              | Class          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `substack_draft_create`     | create a private draft from a title, a subtitle, an audience and a Markdown body, uploading the local images it names; it publishes and emails nothing                                                                                                                                                                                                                    | add            |
| `substack_draft_update`     | change the title, subtitle, body or audience of a draft, given the `revision` that `substack_draft_read` `view` gave it; a published post is refused                                                                                                                                                                                                                      | overwrite      |
| `substack_draft_unschedule` | cancel the scheduled release of a draft, given its `revision`; the draft stays private and nothing is sent; the call reads the draft once afterwards and says whether a release is still there (`shown`); a draft that is published or not scheduled is refused                                                                                                           | overwrite      |
| `substack_draft_publish`    | publish a draft now, given its `revision` and whether to email subscribers (`send_email`, never defaulted); public at once and not undoable; a scheduled draft, one with no title or text, or one Substack's own check names an error for is refused                                                                                                                      | administrative |
| `substack_draft_schedule`   | schedule the release of a draft at a time with a UTC offset (`at`, 5 minutes to a year ahead), given its `revision` and whether to email subscribers (`send_email`, never defaulted); the call reads the draft once afterwards and says whether it shows the release as asked (`shown`); a draft that is published, already scheduled, or has no title or text is refused | administrative |

## Notes (`notes`)

On by default; `read_only` leaves it out. Posts to the account's own profile and
needs no publication. Every call asks the person first, shows the Note as it will
be sent, and counts as one write against the account's daily cap. Nothing is
retried: a write that may have reached Substack fails as `uncertain`, and is not
repeated before a person has looked. No tool reads a Note back, edits it or
deletes it.

| Tool                   | What it does                                                                                                                                                                                                                                             | Class          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `substack_note_create` | post a Note, a short public text of at most 5,000 characters: plain text, one paragraph a line, a bare address as a link, Markdown posted as written; public at once and not undoable here; no image, link attachment or reply; an empty text is refused | administrative |

## Grants (`grants`)

Off by default. Delegates bounded writes for jobs where no person can answer;
see [Writes no one is there to approve](permissions.md#writes-no-one-is-there-to-approve).

| Tool                    | What it does                                             | Class          |
| ----------------------- | -------------------------------------------------------- | -------------- |
| `substack_grant_create` | ask a person to delegate one tool's writes within limits | administrative |
| `substack_grant_read`   | list grants and their use, or read the usage log         | read           |
| `substack_grant_revoke` | remove a grant so no more calls run under it             | overwrite      |
