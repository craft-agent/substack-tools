import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { parseSettings, parseTargetSettings, parseToolSettings, settingsFromOptions } from "./settings"
import { DEFAULT_GRANTS, profile } from "./settings.testing"
import type { Environment } from "./state-dir"

/** Every parser that produces the grants directory: the same input must give the same directory. */
const readers: [string, (flags: string[], env: Environment) => string][] = [
  ["parseSettings", (flags, env) => parseSettings(flags, env, profile).grants.dir],
  ["parseToolSettings", (flags, env) => parseToolSettings(flags, env, profile).grants.dir],
  ["parseTargetSettings", (flags, env) => parseTargetSettings(flags, env, profile).grants.dir],
]

const fromOptions = (options: Record<string, unknown>, env: Environment = {}) =>
  settingsFromOptions(options, env, profile).grants.dir

describe.each(readers)("the grants directory of %s", (_name, read) => {
  test("is grants under the default state directory when neither is set", () => {
    expect(read([], {})).toBe(DEFAULT_GRANTS.dir)
  })

  test("is grants under the state directory a flag or a variable names", () => {
    expect(read(["--state-dir", "/x"], {})).toBe(join("/x", "grants"))
    expect(read([], { DEMO_STATE_DIR: "/env/state" })).toBe(join("/env/state", "grants"))
  })

  test("follows the state directory's default under XDG_STATE_HOME", () => {
    expect(read([], { XDG_STATE_HOME: "/var/state" })).toBe(join("/var/state", profile.name, "grants"))
  })

  test("is the explicit grants_dir, whatever the state directory", () => {
    expect(read(["--state-dir", "/x", "--grants-dir", "/g"], {})).toBe("/g")
    expect(read(["--state-dir", "/x"], { DEMO_GRANTS_DIR: "/env/g" })).toBe("/env/g")
  })

  test("falls back to the state directory when grants_dir is blank", () => {
    expect(read(["--state-dir", "/x", "--grants-dir= "], {})).toBe(join("/x", "grants"))
    expect(read(["--state-dir", "/x"], { DEMO_GRANTS_DIR: " " })).toBe(join("/x", "grants"))
  })
})

describe("the grants directory of settingsFromOptions", () => {
  test("is grants under the default state directory when neither is set", () => {
    expect(fromOptions({})).toBe(DEFAULT_GRANTS.dir)
  })

  test("is grants under the state directory an option or a variable names", () => {
    expect(fromOptions({ state_dir: "/x" })).toBe(join("/x", "grants"))
    expect(fromOptions({}, { DEMO_STATE_DIR: "/env/state" })).toBe(join("/env/state", "grants"))
  })

  test("is the explicit grants_dir, whatever the state directory", () => {
    expect(fromOptions({ state_dir: "/x", grants_dir: "/g" })).toBe("/g")
    expect(fromOptions({ state_dir: "/x" }, { DEMO_GRANTS_DIR: "/env/g" })).toBe("/env/g")
  })

  test("falls back to the state directory when grants_dir is blank", () => {
    expect(fromOptions({ state_dir: "/x", grants_dir: " " })).toBe(join("/x", "grants"))
  })
})
