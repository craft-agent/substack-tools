import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isToolError, type ToolError } from "../errors"
import { cookieVariable, readCookies } from "./cookies"
import { labelPaths, type LabelPaths } from "./labels"

const SID = "fake-sid-0123456789abcdef"
const LLI = "fake-lli-fedcba9876543210"
const COOKIES = `substack.sid=${SID}; substack.lli=${LLI}`
const VARIABLE = cookieVariable("SUBSTACK_TOOLS", "default")
const MAX_BYTES = 64 * 1024

let tempDir: string
let paths: LabelPaths

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "sscookies-"))
  paths = labelPaths(join(tempDir, "state"), "default")
  mkdirSync(paths.dir, { recursive: true })
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

function writeCookieFile(content: string, mode: number): void {
  writeFileSync(paths.cookies, content)
  chmodSync(paths.cookies, mode)
}

function read(env: Record<string, string | undefined> = {}) {
  return readCookies({ paths, variable: VARIABLE, env })
}

async function failureOf(env?: Record<string, string | undefined>): Promise<ToolError> {
  try {
    await read(env)
  } catch (error) {
    if (isToolError(error)) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("readCookies from the variable", () => {
  test("is used, and the file is never opened", async () => {
    writeCookieFile("not a cookie", 0o644)
    const cookies = await read({ [VARIABLE]: `  ${COOKIES}\n` })
    expect(cookies.source).toBe("variable")
    expect(cookies.header).toBe(COOKIES)

    rmSync(paths.dir, { recursive: true })
    expect((await read({ [VARIABLE]: COOKIES })).source).toBe("variable")
  })

  test("a blank or unset variable falls back to the file", async () => {
    writeCookieFile(COOKIES, 0o600)
    for (const env of [{}, { [VARIABLE]: undefined }, { [VARIABLE]: "" }, { [VARIABLE]: " \n\t " }]) {
      expect((await read(env)).source).toBe("file")
    }
  })

  test("without substack.sid it is unauthenticated, invalid, and the file is not consulted", async () => {
    writeCookieFile(COOKIES, 0o600)
    const error = await failureOf({ [VARIABLE]: `substack.lli=${LLI}` })
    expect(error.code).toBe("unauthenticated")
    expect(error.details).toEqual({ reason: "invalid", source: "variable" })
    expect(error.message).toBe(`\`${VARIABLE}\` does not hold substack.sid.`)
  })
})

describe("readCookies from the file", () => {
  test("is read at mode 600 and at mode 400", async () => {
    for (const mode of [0o600, 0o400]) {
      writeCookieFile(`${COOKIES}\n`, mode)
      const cookies = await read()
      expect(cookies.source).toBe("file")
      expect(cookies.header).toBe(COOKIES)
    }
  })

  test("a file of exactly 64 KiB is read, and one byte more is forbidden", async () => {
    const prefix = `substack.sid=${SID}; pad=`
    writeCookieFile(prefix + "x".repeat(MAX_BYTES - prefix.length), 0o600)
    expect((await read()).source).toBe("file")

    writeCookieFile(prefix + "x".repeat(MAX_BYTES - prefix.length + 1), 0o600)
    const error = await failureOf()
    expect(error.code).toBe("forbidden")
    expect(error.details).toEqual({ reason: "unreadable", source: "file" })
    expect(error.message).toContain(paths.cookies)
  })

  test("a file readable by group or others is forbidden, and nothing of it is in the error", async () => {
    for (const mode of [0o640, 0o604, 0o644, 0o660]) {
      writeCookieFile(COOKIES, mode)
      const error = await failureOf()
      expect(error.code).toBe("forbidden")
      expect(error.details).toEqual({ reason: "unreadable", source: "file" })
      expect(error.message).toContain(paths.cookies)
      expect(error.message).toContain("mode 600")
      expect(error.message).not.toContain(SID)
    }
  })

  test("a symlink is forbidden, even to a good file", async () => {
    const target = join(tempDir, "real")
    writeFileSync(target, COOKIES)
    chmodSync(target, 0o600)
    symlinkSync(target, paths.cookies)
    const error = await failureOf()
    expect(error.code).toBe("forbidden")
    expect(error.details).toEqual({ reason: "unreadable", source: "file" })
    expect(error.message).toContain("is a link")
  })

  test("a directory is forbidden", async () => {
    mkdirSync(paths.cookies, { mode: 0o700 })
    const error = await failureOf()
    expect(error.code).toBe("forbidden")
    expect(error.message).toContain("is not a regular file")
  })

  test("a file the user may not open is forbidden", async () => {
    writeCookieFile(COOKIES, 0o000)
    const error = await failureOf()
    expect(error.code).toBe("forbidden")
    expect(error.details).toEqual({ reason: "unreadable", source: "file" })
    expect(error.message).toContain("cannot be opened by this user")
  })

  test("a missing file, or a missing directory, is unauthenticated and missing", async () => {
    const expected = { reason: "missing", account: "default", variable: VARIABLE }
    const error = await failureOf()
    expect(error.code).toBe("unauthenticated")
    expect(error.details).toEqual(expected)
    expect(error.message).toBe(`No cookies for account "default": ${VARIABLE} is not set and there is no cookie file.`)

    rmSync(paths.dir, { recursive: true })
    expect((await failureOf()).details).toEqual(expected)
  })

  test("a file without substack.sid is unauthenticated and invalid, naming the file", async () => {
    for (const content of ["", "\n", `substack.lli=${LLI}`]) {
      writeCookieFile(content, 0o600)
      const error = await failureOf()
      expect(error.code).toBe("unauthenticated")
      expect(error.details).toEqual({ reason: "invalid", source: "file" })
      expect(error.message).toBe(`The cookie file ${paths.cookies} does not hold substack.sid.`)
    }
  })
})

describe("what an error carries", () => {
  test("no message or detail holds a value from the input", async () => {
    const errors: ToolError[] = []
    errors.push(await failureOf({ [VARIABLE]: `substack.lli=${LLI}` }))
    writeCookieFile(`substack.lli=${LLI}`, 0o600)
    errors.push(await failureOf())
    writeCookieFile(COOKIES, 0o644)
    errors.push(await failureOf())
    writeCookieFile(`${COOKIES}; pad=${"x".repeat(MAX_BYTES)}`, 0o600)
    errors.push(await failureOf())

    expect(errors).toHaveLength(4)
    for (const error of errors) {
      const text = JSON.stringify([error.message, error.details])
      expect(text).not.toContain(SID)
      expect(text).not.toContain(LLI)
      expect(error.cause).toBeUndefined()
    }
  })
})
