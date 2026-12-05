# substack-tools

Unofficial Substack tools for coding agents: posts, inbox, stats, drafts, publishing and Notes.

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

## Tools and skills

Each toolset comes with a skill that tells an agent how to use its tools.

- **Grants** (`grants`, off by default): delegates bounded writes for jobs
  where no person can answer.

[`docs/tools.md`](docs/tools.md) lists every tool with what it does and its
write class.

## Documentation

| Document                           | What it covers                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| [Install](docs/install.md)         | every harness's install steps and what to know after installing               |
| [Tools](docs/tools.md)             | every tool, by toolset, with what it does and its write class                 |
| [Settings](docs/settings.md)       | the settings, their flags and variables, and where each harness reads them    |
| [Permissions](docs/permissions.md) | which calls each harness asks about, and grants for writes no one can approve |
| [Development](docs/development.md) | adding a tool, declaring its options, and the repository's layout             |
| [Conventions](docs/conventions.md) | how the tools are named and how they behave                                   |
| [Releasing](RELEASING.md)          | how a release is made                                                         |
| [Contributing](CONTRIBUTING.md)    | how to propose a change and get it merged                                     |

## License

[AGPL-3.0 with Commons Clause](LICENSE)
