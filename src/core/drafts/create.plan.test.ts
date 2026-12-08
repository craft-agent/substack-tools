import { afterEach, describe, expect, test } from "bun:test"
import { nodeMarker } from "../document/marker"
import { ToolError } from "../errors"
import { pngBytes } from "../images/images.testing"
import { toolError } from "../substack/client.testing"
import { substackDraftCreate } from "./create"
import { gateCreate, planCreate } from "./create-plan"
import { BUTTON, cleanUpCreate, createArgs, createFixture } from "./create.testing"

afterEach(cleanUpCreate)

const PAYWALL = { type: "paywall" }

/** The error `run` throws; fails the test when it does not throw a `ToolError`. */
function refusal(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("the local plan of a draft", () => {
  test("trims the title and the subtitle, and a blank subtitle is none", () => {
    expect(planCreate(createArgs({ title: "  A title \n", subtitle: " A subtitle " }))).toMatchObject({
      title: "A title",
      subtitle: "A subtitle",
    })
    for (const subtitle of [undefined, "", "  \n "]) {
      expect(planCreate(createArgs({ subtitle })).subtitle).toBe("")
    }
  })

  test("the audience is everyone unless the call names one", () => {
    expect(planCreate(createArgs()).audience).toBe("everyone")
    expect(planCreate(createArgs({ audience: "only_paid" })).audience).toBe("only_paid")
  })

  test("lists each local image once, in order of first appearance, and the types of the nodes carried whole", () => {
    const markdown = `![a](/a.png)\n\n![b](~/b.png)\n\n![again](/a.png)\n\n${nodeMarker(BUTTON)}\n\n${nodeMarker(PAYWALL)}`
    const plan = planCreate(createArgs({ markdown }))
    expect(plan.paths).toEqual(["/a.png", "~/b.png"])
    expect(plan.localImages).toHaveLength(3)
    expect(plan.kept.map((node) => node.type)).toEqual(["button", "paywall"])
    expect(plan.document.type).toBe("doc")
  })

  test("is the same plan for the same arguments, whatever its earlier runs did to the document", () => {
    const args = createArgs({ markdown: "![a](/a.png)" })
    const first = planCreate(args)
    first.localImages[0]!.image.attrs = { src: "changed" }
    expect(planCreate(args).localImages[0]!.image.attrs).not.toEqual({ src: "changed" })
  })

  test("refuses Markdown with no place in a document, with each kind and line and none of the text", () => {
    const markdown =
      'first\n\n<div>Zephyr</div>\n\ntext with ![x](/a.png) inside\n\n[l](https://e.test "t")\n\n![b](b.png)'
    const error = refusal(() => planCreate(createArgs({ markdown })))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toMatchObject({ reason: "unconverted" })
    const listed = (error.details as { unconverted: { kind: string; line: number | null }[] }).unconverted
    expect(listed.map((item) => item.kind)).toEqual(["html", "image_in_text", "link_title", "image_source"])
    expect(listed.map((item) => item.line)).toEqual([3, 5, 7, 9])
    expect(error.message).toContain("no place in a Substack document")
    expect(error.message).toContain("Remove or rewrite")
    expect(error.message).not.toContain("Zephyr")
  })

  test("lists at most 20 constructs and says how many there are", () => {
    const markdown = Array.from({ length: 25 }, () => "<div>x</div>").join("\n\n")
    const error = refusal(() => planCreate(createArgs({ markdown })))
    expect((error.details as { unconverted: unknown[] }).unconverted).toHaveLength(20)
    expect(error.message).toContain("The first 20 of 25 are listed.")
  })

  test("a blank title or body is refused", () => {
    expect(refusal(() => planCreate(createArgs({ title: " " }))).code).toBe("invalid_argument")
    expect(refusal(() => planCreate(createArgs({ markdown: "\n \n" }))).code).toBe("invalid_argument")
  })
})

describe("the gate of a draft", () => {
  test("passes a valid call without a request", async () => {
    const { ctx, call } = await createFixture()
    await expect(gateCreate(createArgs(), ctx)).resolves.toBeUndefined()
    await expect(substackDraftCreate.gate?.(createArgs(), ctx)).resolves.toBeUndefined()
    expect(call.calls).toEqual([])
  })

  test("passes a call whose image is in an allowed directory, without opening the file", async () => {
    const { ctx, tree } = await createFixture()
    const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const before = await tree.snapshot()
    await expect(gateCreate(createArgs({ markdown: `![a](${path})` }), ctx)).resolves.toBeUndefined()
    expect(await tree.snapshot()).toEqual(before)
  })

  test("refuses an image outside the directories without a request, whatever it says", async () => {
    const { ctx, tree, call } = await createFixture()
    const path = await tree.put(tree.outside, "a.png", pngBytes(3, 4))
    const error = await toolError(gateCreate(createArgs({ markdown: `![a](${path})` }), ctx))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "outside_upload_dirs", image: path })
    expect(call.calls).toEqual([])
  })

  test("refuses Markdown that has no place in a document", async () => {
    const { ctx } = await createFixture()
    const error = await toolError(gateCreate(createArgs({ markdown: "<div>x</div>" }), ctx))
    expect(error.details).toMatchObject({ reason: "unconverted" })
  })

  test("refuses a file that cannot be an image by its name, and one that is not there", async () => {
    const { ctx, tree } = await createFixture()
    const text = await tree.put(tree.allowed, "a.txt", "text")
    expect((await toolError(gateCreate(createArgs({ markdown: `![a](${text})` }), ctx))).details).toMatchObject({
      reason: "not_an_image_name",
    })
    const missing = `${tree.allowed}/missing.png`
    expect((await toolError(gateCreate(createArgs({ markdown: `![a](${missing})` }), ctx))).details).toMatchObject({
      reason: "not_found",
    })
  })
})
