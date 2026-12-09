import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { PLUGIN_NAME } from "./package-name.mjs"

const SERVER = fileURLToPath(new URL("../dist/mcp.js", import.meta.url))
const EXIT_USAGE = 2
const UNKNOWN_TOOL = "unknown_nonexistent_read"
const DRAFT_TOOL = "substack_draft_read"
const DRAFT_METHOD = "view"
const WRITE_TOOLS = [
  "substack_draft_create",
  "substack_draft_update",
  "substack_draft_publish",
  "substack_draft_schedule",
  "substack_draft_unschedule",
  "substack_note_create",
]

/** The tool names the server lists when it is started with `args`. */
async function toolNames(args) {
  const client = new Client({ name: "smoke", version: "0.0.0" })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER, ...args] }))
  try {
    return (await client.listTools()).tools.map((tool) => tool.name)
  } finally {
    await client.close()
  }
}

async function listsTheWriteToolsUnlessReadOnly() {
  const names = await toolNames([])
  const readOnly = await toolNames(["--read-only"])
  for (const tool of WRITE_TOOLS) {
    if (!names.includes(tool)) throw new Error(`Expected ${tool} to be listed, got ${names.join(", ")}.`)
    if (readOnly.includes(tool)) throw new Error(`Expected ${tool} to be left out by --read-only.`)
    console.log(`${tool} is listed by default and left out by --read-only.`)
  }
}

async function listTools() {
  const client = new Client({ name: "smoke", version: "0.0.0" })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER] }))
  try {
    const serverName = client.getServerVersion()?.name
    if (serverName !== PLUGIN_NAME)
      throw new Error(`Expected the server to be named ${PLUGIN_NAME}, got ${serverName}.`)
    const { tools } = await client.listTools()
    console.log(`The MCP server ${serverName} lists ${tools.length} tools.`)

    const methods = tools.find((tool) => tool.name === DRAFT_TOOL)?.inputSchema.properties?.method?.enum
    if (!Array.isArray(methods) || !methods.includes(DRAFT_METHOD)) {
      throw new Error(`Expected ${DRAFT_TOOL} to offer the method ${DRAFT_METHOD}, got ${JSON.stringify(methods)}.`)
    }
    console.log(`${DRAFT_TOOL} lists the methods ${methods.join(", ")}.`)

    const result = await client.callTool({ name: UNKNOWN_TOOL })
    const [block] = result.content
    const code = block?.type === "text" ? JSON.parse(block.text).error?.code : undefined
    if (result.isError !== true || code !== "invalid_argument") {
      throw new Error(`Expected an invalid_argument error result for ${UNKNOWN_TOOL}, got ${JSON.stringify(result)}`)
    }
    console.log(`Calling ${UNKNOWN_TOOL} gives an invalid_argument error result.`)
  } finally {
    await client.close()
  }
}

function rejectsBadSettings() {
  const run = spawnSync(process.execPath, [SERVER, "--toolsets", "bogus"], { encoding: "utf8", stdio: "pipe" })
  if (run.status !== EXIT_USAGE) {
    throw new Error(`Expected exit ${EXIT_USAGE} for --toolsets bogus, got ${run.status}: ${run.stderr}`)
  }
  if (run.stdout !== "") throw new Error(`Expected nothing on stdout for --toolsets bogus, got: ${run.stdout}`)
  console.log(`--toolsets bogus exits ${EXIT_USAGE}: ${run.stderr.trim()}`)
}

try {
  await listTools()
  await listsTheWriteToolsUnlessReadOnly()
  rejectsBadSettings()
} catch (error) {
  console.error(error)
  process.exit(1)
}
