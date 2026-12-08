# AGENTS

substack-tools is a set of tools for coding agents, implemented once and
delivered to several harnesses (OpenCode, Claude Code, Codex, Grok Build,
Antigravity, Hermes Agent) from this repository. Releases are GitHub Releases
tagged `v<version>`; consumers pin a tag or the same npm version.

## Layout

- `src/project.ts` — the package's identity: name, tool ID prefix, setting
  prefix and toolsets. The Hermes plugin's counterpart is `project.py` in its
  package.
- `src/core/` — the tool contract and the tools. Each tool is a spec with a
  Zod v4 argument schema, an output schema, a toolset and a write class;
  `execute` gets a `ToolContext`.
- `src/<entry>/` — one thin entry point per delivery, which turns the specs
  into that harness's tools: `src/opencode/` (native plugin), `src/mcp/` (the
  stdio MCP server the other plugins bundle), and `src/cli/`, the command line
  the Hermes plugin (Python, in `src/hermes/`) calls.
- `docs/conventions.md` — the rules every tool follows.
- `docs/development.md` — how a tool is added, step by step.
- Tests sit beside the code they test (`*.test.ts`, `bun test`).

## Rules

- **Every tool follows [`docs/conventions.md`](docs/conventions.md).** A
  change to a convention changes that file first, with its reason.
- **`src/core/` knows no harness, no caller and no project.** No harness,
  product or machine names, paths or session conventions in code,
  descriptions or messages; the project's names reach it only through the
  entry points. It uses `node:*` modules only, never a runtime's own globals,
  so it runs on Node and Bun.

- **Tool IDs are a public interface.** Permission rules and skills key on them
  (`<prefix>_<domain>_<verb>`); renaming one is a breaking change.
- **A tool's write class is its contract with the harness.** The class sets
  the annotations every entry point publishes, so it must be the strictest
  class the tool's arguments can reach. `read_only` registers no write tool;
  annotations are hints, never the boundary.
- **Every program a tool runs goes through one runner**, which fixes a
  non-interactive environment and maps failures to error codes.
- **Every request to Substack goes through the one client, under the label's
  pacing.** A tool never opens a connection or the state files itself;
  otherwise a call escapes the caps and the remembered refusal that keep the
  account from being limited.
- **Cookies never leave the client.** They are never an argument, a setting,
  a tool's input, a result, an error or a log line, and every string that
  leaves the client has them masked. Tests use made-up values.
- **The session's cookies go only to `substack.com` and its subdomains.**
  Every other host is read without them, and only when it is a public name; a
  host a caller names must not receive the session or reach the local
  network.
- **A write is never retried, and one that may have reached Substack throws
  `uncertain`**, never success or a plain failure: a wrong guess publishes
  twice, or emails twice.
- **Only a write that risks nothing public names a target that can be
  saved.** A new body, a local image, a change to a scheduled draft, a
  release and a Note give `*`, so a stored answer never covers a write whose
  text is the risk or one that takes a file off the machine.
- **Reads and writes stay in separate toolsets**, each with its own skill, so
  a caller under `read_only` is given no skill that describes a write.
- **A read of any publication names it.** No argument left out and no
  setting means the user's own, so a call reads the same thing on every
  account.
- **No test reaches Substack.** The client is tested against a fake server
  and the tools against a fake client.
- **Every commit stays small.** The pre-commit hook rejects a commit over 500
  reviewable changed lines; split the change instead of raising the limit.

## Commands

- `pnpm test`, `pnpm run typecheck`, `pnpm run format`, `pnpm run format:check`
- Single file: `bun test <path>`
- `pnpm run build && pnpm run smoke`, `pnpm run manifests:check`
- Hermes plugin (Python): `python -m unittest discover -s src/hermes/tests`
