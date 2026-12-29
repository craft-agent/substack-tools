# Accounts

A label names one Substack account, `default` unless you name another; a call
picks one with its `account` argument, which may be left out while there is
only one. Everything the package keeps lives under the `state_dir`
[setting](settings.md), by default `$XDG_STATE_HOME/substack-tools`, else
`~/.local/state/substack-tools`, in one directory per role (each mode 700):

```text
<state root>/
  accounts/<label>/   one account: its cookie file, the calls counted, the lock, Substack's verdicts
  grants/             grants and their log, unless grants_dir moves them
```

Only the cookie file is a secret. The rest holds times and a fingerprint of
the session cookie, so the directory can be read to find out what happened.

## The cookies

The tools sign in as your own account with the cookies a browser holds for
substack.com. Whoever holds them is signed in as you until Substack ends the
session, so they are never an argument, a setting or anything an agent is
given: do not paste them into a conversation.

A label's cookies come from `SUBSTACK_TOOLS_COOKIES_<LABEL>`
(`SUBSTACK_TOOLS_COOKIES_DEFAULT` for `default`) when it is set and not blank,
else from the label's cookie file (mode 600), which the login command writes
from standard input. The value is `substack.sid=…; substack.lli=…`, copied
from a browser signed in to substack.com: `substack.sid` is the session and
is required, and any other cookie given is sent with it. Codex forwards no
variable whose name depends on a label, so use the file there.

## Setting up

These are commands a person runs, never tools. `substack-tools-cli` is the
package's command line
(`npx -y -p @craftsamo/substack-tools@<version> substack-tools-cli …`), and
each takes `--state-dir <path>` when the state root is not the default.

```sh
substack-tools-cli login [--account <label>]    # check the cookies with Substack and store them
substack-tools-cli confirm [--account <label>]  # give Substack the code it asks for before it releases a post
substack-tools-cli remove --account <label>     # delete an account's local state
```

`login` asks for the cookie string without echoing it on a terminal, or reads
it piped, and checks that `substack.sid` is there. It then asks Substack once
who the session signs in as, which counts as one read of that account, and
writes the label's cookie file only when Substack names a signed-in user,
saying who. When Substack does not accept the cookies, limits the account or
does not answer, nothing is stored and an older cookie file stays as it was.
With `SUBSTACK_TOOLS_COOKIES_<LABEL>` set it checks those cookies the same
way and stores nothing.

`confirm` is for the day Substack answers a request with a refusal of the type
`reauthentication_required`, as it did for scheduling a release, while the
session still reads and writes drafts. Substack then wants the person to show
that they are there, with a code it emails to the account's address or an
authenticator app shows, and signing in again does not do it. The command asks
Substack on the host of the account's own publication to start the
confirmation (`--publication <name>` picks the publication when the account
has several), says where the code comes from, then takes the code without
echoing it on a terminal, or piped, and sends it. White space in the code is
dropped, and the code is never an argument. On a terminal a code Substack does
not take can be typed again, up to three tries in all, and the start, which
sends an email, is sent once; a pipe gets one try. Its two requests are two
calls of the account, each counted as a write and a gap apart, with the typing
between them. When Substack asks for no confirmation the command says so and
reads nothing. Once it confirms, what Substack refused can be tried again.
How long a confirmation lasts is not known; one was still good nearly six
hours later.

`remove` asks you to type the label back, or takes `--yes` where there is no
terminal, and refuses while a call for the account is running. The variable,
if you set one, stays yours to unset.

## Pacing

Every call for a label is paced, so the account moves at the pace of a
person: one call at a time across every process sharing the state directory,
`call_gap_seconds` apart, at most `reads_per_hour` and `reads_per_day` reads
and `writes_per_day` writes (see [settings](settings.md) for the defaults and
bounds). Past a cap, or while Substack rate-limits the account, a call fails
as `rate_limited`, saying when to try again, without contacting Substack. A
session Substack refuses is remembered, and nothing reaches Substack again
until the cookies change.

In OpenCode and Hermes, what the prompt of a release shows is read in a call of
its own, which has 10 seconds, the wait for its turn included. A publish or a
schedule that takes longer to describe is refused, and nothing is sent: call it
again on its own, once the gap has passed. With a `call_gap_seconds` of 10 or
more, that happens whenever another call came just before, and also when the
answer comes right after its prompt, since the draft is read once more before
the release.

## When something is wrong

`substack_account_read` reports each account from its local state, without a
request: where its cookies come from, whether Substack refused them, a
running rate limit, the calls used against the caps, and the one step to take
next. When that step is signing in again, it gives the `login` command to
run, and an error from any other tool that needs it carries the same command
in `details.recovery_command`. An error with `details.reason`
`reauthentication` carries the `confirm` command there instead: the session is
fine, and Substack wants the person confirmed before that one call.

Any other refusal from Substack (`forbidden`, `not_found`, or a status the
tools do not know) gives `details.substack_type` when Substack named its kind,
a single word such as `single`. It is the first thing to look at when a call
fails in a way none of the above explains.
