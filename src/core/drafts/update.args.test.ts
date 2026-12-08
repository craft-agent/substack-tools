import { afterEach, describe, expect, test } from "bun:test"
import { pngBytes } from "../images/images.testing"
import { toolError } from "../substack/client.testing"
import { cleanUpCreate } from "./create.testing"
import { gateUpdate, planUpdate } from "./update-plan"
import { draftUpdateInput, MAX_REVISION_LENGTH } from "./update-schemas"
import { OLD_REVISION, refusal, updateArgs, updateFixture } from "./update.testing"
import { MAX_MARKDOWN_LENGTH, MAX_SUBTITLE_LENGTH, MAX_TITLE_LENGTH } from "./write-schemas"

afterEach(cleanUpCreate)

describe("the schema of the arguments of a change to a draft", () => {
  test.each([
    ["a title at its limit", { title: "t".repeat(MAX_TITLE_LENGTH) }],
    ["a subtitle at its limit", { subtitle: "s".repeat(MAX_SUBTITLE_LENGTH) }],
    ["an empty subtitle", { subtitle: "" }],
    ["a body at its limit", { markdown: "m".repeat(MAX_MARKDOWN_LENGTH) }],
    ["every audience", { audience: "only_free" }],
    ["replace_unsupported", { markdown: "x", replace_unsupported: true }],
    ["an account and a publication", { title: "T", account: "default", publication: "ann.substack.com" }],
    ["a revision of the longest length", { title: "T", revision: "a".repeat(MAX_REVISION_LENGTH) }],
  ])("accepts %s", (_name, parts) => {
    expect(draftUpdateInput.safeParse({ title: "T", draft: "7", revision: OLD_REVISION, ...parts }).success).toBe(true)
  })
})

describe("what the arguments alone decide", () => {
  test("a change that names every field is planned with them trimmed", () => {
    expect(
      planUpdate(
        updateArgs({
          title: " T ",
          subtitle: " S ",
          audience: "founding",
          markdown: "x\n\n![a](/a.png)",
          replace_unsupported: true,
        }),
      ),
    ).toEqual({
      id: 7,
      revision: OLD_REVISION,
      title: "T",
      subtitle: "S",
      audience: "founding",
      markdown: "x\n\n![a](/a.png)",
      replaceUnsupported: true,
      paths: ["/a.png"],
    })
  })

  test("only the fields given are in the plan, and a blank subtitle clears it", () => {
    expect(planUpdate(updateArgs({ title: undefined, subtitle: "  \n" }))).toEqual({
      id: 7,
      revision: OLD_REVISION,
      subtitle: "",
      replaceUnsupported: false,
      paths: [],
    })
    expect(planUpdate(updateArgs({ subtitle: "" })).subtitle).toBe("")
  })

  test.each([
    ["none of the four fields", { title: undefined }],
    ["a blank title", { title: " \n " }],
    ["an empty title", { title: "" }],
    ["a blank body", { markdown: " \n\n " }],
    ["replace_unsupported without markdown", { replace_unsupported: true }],
    ["replace_unsupported that is false, without markdown", { replace_unsupported: false }],
    ["a draft that is not an id", { draft: "abc" }],
    ["a draft of 0", { draft: "0" }],
    ["a revision that is too short", { revision: OLD_REVISION.slice(1) }],
    ["a revision that is too long", { revision: `${OLD_REVISION}0` }],
    ["a revision in capitals", { revision: OLD_REVISION.toUpperCase().replace(/[0-9]/g, "A") }],
    ["a revision that is not hex", { revision: "g".repeat(32) }],
    ["a revision with spaces around it", { revision: ` ${OLD_REVISION} ` }],
    ["a revision that is empty", { revision: "" }],
    ["Markdown with no place in a document", { markdown: "<div>x</div>" }],
  ])("refuses %s as invalid_argument", (_name, parts) => {
    const error = refusal(() => planUpdate(updateArgs(parts)))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain(OLD_REVISION)
  })

  test("a refusal of Markdown that has no form says `unconverted` and none of the text, and one of a lone `replace_unsupported` names `markdown`", () => {
    const error = refusal(() => planUpdate(updateArgs({ markdown: "<div>Zephyr</div>" })))
    expect(error.details).toMatchObject({ reason: "unconverted" })
    expect(error.message).not.toContain("Zephyr")
    expect(refusal(() => planUpdate(updateArgs({ replace_unsupported: true }))).message).toContain("`markdown`")
  })

  test("the gate refuses what the plan refuses and an image outside the directories, with no request", async () => {
    const { ctx, tree, call } = await updateFixture()
    await expect(gateUpdate(updateArgs(), ctx)).resolves.toBeUndefined()
    expect((await toolError(gateUpdate(updateArgs({ title: undefined }), ctx))).code).toBe("invalid_argument")
    const path = await tree.put(tree.outside, "a.png", pngBytes(3, 4))
    const error = await toolError(gateUpdate(updateArgs({ markdown: `![a](${path})` }), ctx))
    expect(error.details).toEqual({ reason: "outside_upload_dirs", image: path })
    expect(call.calls).toEqual([])
  })

  test("the gate passes an image in an allowed directory without opening the file", async () => {
    const { ctx, tree } = await updateFixture()
    const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const before = await tree.snapshot()
    await expect(gateUpdate(updateArgs({ markdown: `![a](${path})` }), ctx)).resolves.toBeUndefined()
    expect(await tree.snapshot()).toEqual(before)
  })
})
