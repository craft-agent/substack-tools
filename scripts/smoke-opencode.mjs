import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { fileURLToPath, pathToFileURL } from "node:url"
import { PLUGIN_NAME } from "./package-name.mjs"

const PLUGIN = fileURLToPath(new URL("../dist/opencode.js", import.meta.url))
const SERVER = fileURLToPath(new URL("../dist/mcp.js", import.meta.url))
const DRAFT_TOOL = "substack_draft_read"
const DRAFT_METHOD = "view"

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

/** The tool names the MCP server lists with default settings; it draws on the same registry as the plugin. */
async function mcpToolNames() {
  const client = new Client({ name: "smoke", version: "0.0.0" })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER] }))
  try {
    return (await client.listTools()).tools.map((tool) => tool.name).sort()
  } finally {
    await client.close()
  }
}

try {
  const { default: plugin } = await import(pathToFileURL(PLUGIN).href)
  expect(
    typeof plugin?.id === "string" && typeof plugin.setup === "function" && typeof plugin.server === "function",
    `Expected a default export with id, setup and server, got ${JSON.stringify(Object.keys(plugin ?? {}))}.`,
  )
  expect(plugin.id === PLUGIN_NAME, `Expected the plugin to be named ${PLUGIN_NAME}, got ${plugin.id}.`)
  console.log(`The OpenCode plugin ${plugin.id} exports setup and server.`)

  const expected = await mcpToolNames()

  const added = []
  const skills = []
  const draftMethods = []
  await plugin.setup({
    options: {},
    tool: {
      transform: async (callback) =>
        callback({
          add: (tool) => {
            added.push(tool.name)
            if (tool.name === DRAFT_TOOL) draftMethods.push(...tool.input.shape.method.options)
          },
        }),
    },
    skill: { transform: async (callback) => callback({ add: (skill) => skills.push(skill.id) }) },
    session: { get: async () => ({}) },
    permission: { assert: async () => {} },
  })
  expect(
    JSON.stringify(added.sort()) === JSON.stringify(expected),
    `Expected setup to register ${JSON.stringify(expected)}, got ${JSON.stringify(added)}.`,
  )
  console.log(`setup registers ${added.length} tools (as many as the MCP server lists) and ${skills.length} skills.`)
  expect(
    draftMethods.includes(DRAFT_METHOD),
    `Expected setup to offer ${DRAFT_TOOL} the method ${DRAFT_METHOD}, got ${JSON.stringify(draftMethods)}.`,
  )
  console.log(`setup gives ${DRAFT_TOOL} the methods ${draftMethods.join(", ")}.`)

  const { tool } = await plugin.server({}, {})
  const served = Object.keys(tool).sort()
  expect(
    JSON.stringify(served) === JSON.stringify(expected),
    `Expected server to return ${JSON.stringify(expected)}, got ${JSON.stringify(served)}.`,
  )
  console.log(`server returns ${served.length} tools.`)
  const servedMethods = tool[DRAFT_TOOL]?.args.method.options
  expect(
    Array.isArray(servedMethods) && servedMethods.includes(DRAFT_METHOD),
    `Expected server to offer ${DRAFT_TOOL} the method ${DRAFT_METHOD}, got ${JSON.stringify(servedMethods)}.`,
  )
  console.log(`server gives ${DRAFT_TOOL} the methods ${servedMethods.join(", ")}.`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
