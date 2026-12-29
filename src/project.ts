import type { OptionSpec } from "./core"

/** What makes this package itself; a project made from the starter sets these once (the setup script does). */
export const PROJECT = {
  /** The plugin, MCP server and program name. */
  name: "substack-tools",
  /** The command line the Hermes plugin calls. */
  cli: "substack-tools-cli",
  /** Every tool ID starts with `<toolPrefix>_`. */
  toolPrefix: "substack",
  /** Every setting's environment variable is `<envPrefix>_<SETTING>`. */
  envPrefix: "SUBSTACK_TOOLS",
  /** The toolsets, in the order `all` lists them. */
  toolsets: ["account", "posts", "inbox", "publication", "drafts", "publishing", "notes"] as readonly string[],
  /** The toolsets on when a setting names none. */
  defaultToolsets: ["account", "posts", "inbox", "publication", "drafts", "publishing", "notes"] as readonly string[],
  /** The package's own settings, which the tools themselves read: each snake_case name and its type, with bounds when it needs them. */
  options: {
    state_dir: "path",
    call_gap_seconds: { type: "number", integer: true, min: 1, max: 3600 },
    reads_per_hour: { type: "number", integer: true, min: 1, max: 120 },
    reads_per_day: { type: "number", integer: true, min: 1, max: 600 },
    writes_per_day: { type: "number", integer: true, min: 1, max: 50 },
    upload_dirs: { type: "paths", max: 20 },
  } as Readonly<Record<string, OptionSpec>>,
  /** The environment variables the tools read besides the settings, which Codex forwards to the server after them. One that holds a credential is also in the Hermes plugin's `SECRET_VARIABLES`. */
  toolVariables: ["XDG_STATE_HOME"] as readonly string[],
} as const
