# agent-tool-starter

A starter for tool packages that coding agents call: one implementation delivered to every harness.

It runs in OpenCode, Claude Code, Codex, Grok Build, Antigravity, Hermes Agent
and any other MCP host, and needs [Node.js](https://nodejs.org/) 24 or later.

<!-- starter -->

## Using this starter

This repository is a GitHub template. A project made from it implements its
tools once in `src/core/`, and the skeleton delivers them to each harness.
The setup renames everything that names the package in one step.

1. On GitHub, choose **Use this template** and create the repository, then
   clone it.
2. Install, then run the setup once, from the clone:

   ```sh
   corepack enable
   pnpm install
   pnpm run setup -- --prefix <prefix> --description "<one line>" --dry-run
   pnpm run setup -- --prefix <prefix> --description "<one line>"
   ```

   The setup shows every change and asks before writing; `--dry-run` writes
   nothing.

3. Rebuild and check, then commit the result:

   ```sh
   pnpm install
   pnpm run build && pnpm run manifests
   pnpm run typecheck && pnpm test && pnpm run smoke
   ```

[`scripts/setup/README.md`](scripts/setup/README.md) lists the options and
what the setup changes.

<!-- /starter -->

## Install

Install from a release, never from the default branch: only a release tag
carries the built `dist/`. In the commands below, `<version>` is a release's
version (`1.2.3`).

OpenCode takes the package in `opencode.json`:

```json
{
  "plugins": [{ "package": "@craftsamo/agent-tool-starter@<version>" }],
  "permissions": [{ "action": "example_*", "resource": "*", "effect": "ask" }]
}
```

The other harnesses install it as a plugin:

```sh
# Claude Code
claude plugin marketplace add craftsamo/agent-tool-starter#v<version>
claude plugin install agent-tool-starter@agent-tool-starter

# Codex
codex plugin marketplace add craftsamo/agent-tool-starter --ref v<version>
codex plugin add agent-tool-starter@agent-tool-starter

# Grok Build
grok plugin install craftsamo/agent-tool-starter@v<version> --trust

# Antigravity
agy plugin install https://github.com/craftsamo/agent-tool-starter/tree/v<version>

# Hermes Agent installs a commit: <sha> is the one the release tag names
gh api repos/craftsamo/agent-tool-starter/commits/v<version> --jq .sha
hermes plugins install craftsamo/agent-tool-starter --ref <sha>
hermes plugins enable agent-tool-starter
```

[`docs/install.md`](docs/install.md) covers OpenCode V1, any other MCP host,
and what each harness needs to know after installing.

## Tools and skills

Each toolset comes with a skill that tells an agent how to use its tools.

<!-- example -->

- **Notes** (`notes`): an example toolset, Markdown notes in the working
  tree's `notes/` folder.

<!-- /example -->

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
