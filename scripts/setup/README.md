# Setup

`pnpm run setup` renames the starter to the project made from it, once:
everything that names the package (its npm name, plugin and server names, tool
prefix, setting variables, Hermes package and manifests). The
[README](../../README.md#using-this-starter) gives the steps, and
`pnpm run setup -- --help` prints the options below.

## Options

The name and owner default to those of the clone's `origin`.

| Option           | Default                         | Meaning                                                     |
| ---------------- | ------------------------------- | ----------------------------------------------------------- |
| `--prefix`       | (required)                      | the tool ID prefix, `[a-z][a-z0-9]*`: `git` gives `git_*`   |
| `--description`  | (required)                      | the one-line description of the package and its plugins     |
| `--name`         | the `origin` repository's name  | the package, plugin, server and program name, in kebab-case |
| `--owner`        | the `origin` repository's owner | the GitHub owner the URLs and the registry name use         |
| `--scope`        | `@<owner>`                      | the npm scope                                               |
| `--marketplace`  | `<name>`                        | the plugin marketplace name of Claude Code and Codex        |
| `--author`       | `<owner>`                       | the author in the manifests and the license holder          |
| `--author-url`   | `https://github.com/<owner>`    | the author URL in the plugin manifests                      |
| `--publisher`    | `<author>`                      | the marketplace publisher in the plugin catalogs            |
| `--keep-example` |                                 | keep the example notes tools, renamed to the prefix         |
| `--dry-run`      |                                 | show the changes without writing                            |
| `--yes`          |                                 | write without asking                                        |

Claude Code and Codex tell marketplaces apart by name, so each package needs
its own `--marketplace` name, even beside another package of the same owner;
the default, the package name, gives it one. The setup allows only letters,
digits, hyphens and underscores, which both accept, and refuses the names either
one reserves. Claude Code may also refuse a name containing `claude` or
`anthropic`, as one that impersonates its own marketplaces.

## What it changes

The setup removes the example notes tools unless `--keep-example` is given,
drops `"private": true` so the package can be published, starts its version at
`0.0.0` whatever the starter's release was, and deletes itself and the README's
"Using this starter" section. It also writes `opencode.jsonc`, whose `starter`
reference lets an agent in OpenCode read this repository beside the project; add
the project's own references there. It refuses to run on a working tree with
uncommitted changes. To take later improvements of the starter, add it as a
remote and merge its default branch.
