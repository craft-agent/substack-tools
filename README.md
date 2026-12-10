# substack-tools

Unofficial Substack tools for coding agents: posts, inbox, stats, drafts, publishing and Notes.

> [!WARNING]
> These tools use no official API. They call the endpoints Substack's web app
> uses, signed in as your own account with a browser session's cookies.
> [Substack's terms](https://substack.com/tos) forbid scraping it by automated
> means and reverse engineering it, and let Substack terminate an account at
> once; the endpoints are undocumented and can change. The tools keep to the
> pace of a person and ask before every write, but the risk to the account is
> yours. The cookies are the account: whoever holds them is signed in as it
> until Substack ends the session.

It runs in OpenCode, Claude Code, Codex, Grok Build, Antigravity, Hermes Agent
and any other MCP host, and needs [Node.js](https://nodejs.org/) 24 or later.

## Install

Install from a release, never from the default branch: only a release tag
carries the built `dist/`. In the commands below, `<version>` is a release's
version (`1.2.3`).

OpenCode takes the package in `opencode.json`:

```json
{
  "plugins": [{ "package": "@craftsamo/substack-tools@<version>" }],
  "permissions": [{ "action": "substack_*", "resource": "*", "effect": "ask" }]
}
```

The other harnesses install it as a plugin:

```sh
# Claude Code
claude plugin marketplace add craft-agent/substack-tools#v<version>
claude plugin install substack-tools@substack-tools

# Codex
codex plugin marketplace add craft-agent/substack-tools --ref v<version>
codex plugin add substack-tools@substack-tools

# Grok Build
grok plugin install craft-agent/substack-tools@v<version> --trust

# Antigravity
agy plugin install https://github.com/craft-agent/substack-tools/tree/v<version>

# Hermes Agent installs a commit: <sha> is the one the release tag names
gh api repos/craft-agent/substack-tools/commits/v<version> --jq .sha
hermes plugins install craft-agent/substack-tools --ref <sha>
hermes plugins enable substack-tools
```

[`docs/install.md`](docs/install.md) covers OpenCode V1, any other MCP host,
and what each harness needs to know after installing.

## Signing in

The tools act as your own Substack account, with the cookies a browser holds
for substack.com. A person stores them once, in a terminal, and never gives
them to an agent:

```sh
substack-tools-cli login
```

It asks for `substack.sid=…; substack.lli=…` without echoing it, asks
Substack once who that signs in as, and stores the cookies only when Substack
names a signed-in user. [`docs/accounts.md`](docs/accounts.md) covers several
accounts, the variable that can supply the cookies instead, and pacing.

Before it releases a post, Substack may ask the person to confirm that it is
them, with a code it emails. A tool then fails with the command to run, which
takes the code in the terminal, never from an agent:

```sh
substack-tools-cli confirm
```

## Tools and skills

Each toolset comes with a skill that tells an agent how to use its tools.

- **Grants** (`grants`, off by default): delegates bounded writes for jobs
  where no person can answer.

All seven Substack toolsets are in place, and none is released yet. Reads and
writes are separate toolsets, so a caller can be given exactly what it should
reach, and `read_only` leaves no write tool and no write skill:

| Toolset       | What it does                                                         | Writes |
| ------------- | -------------------------------------------------------------------- | ------ |
| `account`     | the accounts set up, their session's state and the calls used        | no     |
| `posts`       | any publication's archive and search, and a post in full             | no     |
| `inbox`       | the posts of the publications the account subscribes to              | no     |
| `publication` | the account's own published posts and its numbers                    | no     |
| `drafts`      | the account's drafts, as Markdown, and Substack's pre-publish checks | no     |
| `publishing`  | create and update a draft, publish it, schedule it, cancel a release | yes    |
| `notes`       | post a Note                                                          | yes    |

Notes, comments and chats are not read; a draft is never deleted and a
published post never edited.

[`docs/tools.md`](docs/tools.md) lists every tool with what it does and its
write class.

## Documentation

| Document                           | What it covers                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| [Install](docs/install.md)         | every harness's install steps and what to know after installing               |
| [Accounts](docs/accounts.md)       | the cookies, signing in and removing an account, pacing                       |
| [Tools](docs/tools.md)             | every tool, by toolset, with what it does and its write class                 |
| [Settings](docs/settings.md)       | the settings, their flags and variables, and where each harness reads them    |
| [Permissions](docs/permissions.md) | which calls each harness asks about, and grants for writes no one can approve |
| [Development](docs/development.md) | adding a tool, declaring its options, and the repository's layout             |
| [Conventions](docs/conventions.md) | how the tools are named and how they behave                                   |
| [Releasing](RELEASING.md)          | how a release is made                                                         |
| [Contributing](CONTRIBUTING.md)    | how to propose a change and get it merged                                     |

## License

[AGPL-3.0 with Commons Clause](LICENSE)
