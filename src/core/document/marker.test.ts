import { describe, expect, test } from "bun:test"
import { b64 } from "./builders.testing"
import { FIXTURES } from "./fixtures.testing"
import { sameJson } from "./canonical"
import { ATTRS_MARKER_NAME, NODE_MARKER_NAME, attrsMarker, nodeMarker, readMarker, type Marker } from "./marker"
import { walkNodes, type DocNode } from "./node"

describe("the written form", () => {
  test("the node and attrs marker names are fixed strings", () => {
    expect(NODE_MARKER_NAME).toBe("substack-node:v1")
    expect(ATTRS_MARKER_NAME).toBe("substack-attrs:v1")
  })

  test("a node is its canonical JSON in base64url without padding", () => {
    const node: DocNode = { type: "paragraph", attrs: { textAlign: null } }
    expect(nodeMarker(node)).toBe(`<!-- substack-node:v1 ${b64('{"attrs":{"textAlign":null},"type":"paragraph"}')} -->`)
  })

  test("attrs are their canonical JSON in base64url without padding", () => {
    expect(attrsMarker({ textAlign: "center", a: 1 })).toBe(
      `<!-- substack-attrs:v1 ${b64('{"a":1,"textAlign":"center"}')} -->`,
    )
    expect(attrsMarker({ k: "a" })).not.toContain("=")
  })

  test("the same value gives the same marker in any key order", () => {
    expect(attrsMarker({ a: 1, b: 2 })).toBe(attrsMarker({ b: 2, a: 1 }))
  })
})

describe("readMarker round trip", () => {
  for (const [name, fixture] of Object.entries(FIXTURES)) {
    test(`every node of ${name} comes back unchanged`, () => {
      for (const node of walkNodes(fixture)) {
        const marker = readMarker(nodeMarker(node))
        expect(marker?.kind).toBe("node")
        expect(sameJson(marker?.kind === "node" ? marker.node : undefined, node)).toBe(true)
      }
    })

    test(`the attrs of every node of ${name} come back unchanged`, () => {
      for (const node of walkNodes(fixture)) {
        if (node.attrs === undefined) continue
        const marker = readMarker(attrsMarker(node.attrs))
        expect(marker?.kind).toBe("attrs")
        expect(sameJson(marker?.kind === "attrs" ? marker.attrs : undefined, node.attrs)).toBe(true)
      }
    })
  }

  test("carries Japanese text", () => {
    const node: DocNode = { type: "text", text: "日本語の「強調」🎌" }
    expect(readMarker(nodeMarker(node))).toEqual({ kind: "node", node })
  })

  test("reads a marker with surrounding whitespace, padding and extra inner spaces", () => {
    const payload = b64('{"type":"paywall"}')
    const expected: Marker = { kind: "node", node: { type: "paywall" } }
    expect(readMarker(`\n  <!-- substack-node:v1 ${payload} -->  \n`)).toEqual(expected)
    expect(readMarker(`<!--   substack-node:v1  \t ${payload}   -->`)).toEqual(expected)
    expect(readMarker(`<!--substack-node:v1 ${payload}-->`)).toEqual(expected)
    const attrs = b64('{"a":1}')
    expect(readMarker(`<!-- substack-attrs:v1 ${attrs}= -->`)).toEqual({ kind: "attrs", attrs: { a: 1 } })
    expect(readMarker(`<!-- substack-attrs:v1 ${attrs}== -->`)).toEqual({ kind: "attrs", attrs: { a: 1 } })
  })
})

describe("readMarker on text that is no marker", () => {
  test.each([
    ["an ordinary comment", "<!-- a note to myself -->"],
    ["an empty comment", "<!---->"],
    ["plain text", "just words"],
    ["an empty string", ""],
    ["other html", '<div class="x">hello</div>'],
    ["a tag the converter writes", "<strong>"],
    ["a comment about substack", "<!-- substack is fine -->"],
  ])("gives undefined for %s", (_name, html) => {
    expect(readMarker(html)).toBeUndefined()
  })
})
