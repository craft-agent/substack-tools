import { describe, expect, test } from "bun:test"
import { p, text } from "./builders.testing"
import { blocksOf, convert, plainImage } from "./from-markdown.testing"
import { attrsMarker } from "./marker"

describe("markdownToDocument block images", () => {
  test("an image alone in a paragraph is a captionedImage", () => {
    const result = convert("![A picture](https://example.com/a.png)")
    expect(result.document.content).toEqual([plainImage({ src: "https://example.com/a.png", alt: "A picture" })])
    expect(result.localImages).toEqual([])
    expect(result.unconverted).toEqual([])
  })

  test("an empty alt is null", () => {
    expect(blocksOf("![](https://example.com/a.png)")).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: null }),
    ])
  })

  describe("an empty alt", () => {
    const empty = (alt: unknown): string => `![](https://example.com/a.png)\n${attrsMarker({ alt })}`
    const altOf = (markdown: string): unknown => blocksOf(markdown)[0]!.content![0]!.attrs!.alt

    test("is the empty text where the marker says so, and null otherwise", () => {
      expect(altOf(empty(""))).toBe("")
      expect(altOf(empty(null))).toBeNull()
      expect(altOf(empty("x"))).toBeNull()
      expect(altOf(empty(1))).toBeNull()
      expect(altOf("![](https://example.com/a.png)")).toBeNull()
    })

    test("never wins over an alt the Markdown has", () => {
      expect(altOf(`![a](https://example.com/a.png)\n${attrsMarker({ alt: "" })}`)).toBe("a")
    })

    test("keeps the rest of the marker, and the local image's node is still the one in the document", () => {
      const result = convert(`![](/tmp/a.png)\n${attrsMarker({ alt: "", width: 640 })}`)
      expect(result.document.content![0]!.content![0]!.attrs).toEqual({
        src: "/tmp/a.png",
        alt: "",
        href: null,
        width: 640,
      })
      expect(result.localImages[0]!.image).toBe(result.document.content![0]!.content![0]!)
    })
  })

  test("the alt is the text of what it holds", () => {
    expect(blocksOf("![a *b* `c` ![d](e.png)](https://example.com/a.png)")).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: "a b c d" }),
    ])
  })

  test("a title is the caption", () => {
    expect(blocksOf('![a](https://example.com/a.png "A *caption*")')).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: "a", caption: [text("A *caption*")] }),
    ])
    expect(blocksOf('![a](https://example.com/a.png "")')).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: "a" }),
    ])
  })

  test("an image in a link says where the link goes, and the link's title is listed", () => {
    const result = convert('[![a](https://example.com/a.png)](https://example.com/where "T")')
    expect(result.document.content).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: "a", href: "https://example.com/where" }),
    ])
    expect(result.unconverted).toEqual([{ kind: "link_title", line: 1 }])
  })

  test("line breaks around the image are ignored", () => {
    expect(blocksOf("![a](https://example.com/a.png)\n")).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: "a" }),
    ])
    expect(blocksOf("[\n![a](https://example.com/a.png)\n](https://example.com/b)")).toEqual([
      plainImage({ src: "https://example.com/a.png", alt: "a", href: "https://example.com/b" }),
    ])
  })

  test("remote sources are left alone, whatever the case", () => {
    const result = convert(
      "![a](HTTP://example.com/a.png)\n\n![b](//example.com/b.png)\n\n![c](Https://example.com/c.png)",
    )
    expect(result.localImages).toEqual([])
    expect(result.unconverted).toEqual([])
    expect(result.document.content).toHaveLength(3)
  })

  test("an absolute path is a local image, and its node is the one in the document", () => {
    const result = convert("![a](/tmp/pictures/a.png)")
    const image = result.document.content![0]!.content![0]!
    expect(result.localImages).toEqual([{ path: "/tmp/pictures/a.png", image }])
    expect(result.localImages[0]!.image).toBe(image)
    expect(image.attrs).toMatchObject({ src: "/tmp/pictures/a.png", alt: "a" })
    expect(result.unconverted).toEqual([])
  })

  test("a path under the home directory is local, and a space is written as %20 or in angle brackets", () => {
    const result = convert("![a](~/My%20Pictures/a.png)\n\n![b](<~/My Pictures/b.png>)\n\n![c](</tmp/50%25 off.png>)")
    expect(result.localImages.map((local) => local.path)).toEqual([
      "~/My Pictures/a.png",
      "~/My Pictures/b.png",
      "/tmp/50% off.png",
    ])
    expect(result.localImages.map((local) => local.image.attrs!.src)).toEqual([
      "~/My%20Pictures/a.png",
      "~/My Pictures/b.png",
      "/tmp/50%25 off.png",
    ])
  })

  test("a path with characters outside ASCII is given decoded", () => {
    const result = convert("![a](/tmp/写真.png)")
    expect(result.localImages.map((local) => local.path)).toEqual(["/tmp/写真.png"])
  })

  test("the same local image twice gives two entries, each at its own node", () => {
    const result = convert("![a](/tmp/a.png)\n\n![a](/tmp/a.png)")
    expect(result.localImages).toHaveLength(2)
    const [first, second] = result.document.content!.map((block) => block.content![0]!)
    expect(result.localImages[0]!.image).toBe(first!)
    expect(result.localImages[1]!.image).toBe(second!)
    expect(first).not.toBe(second)
  })

  test("a relative path or another scheme is built and listed", () => {
    const result = convert("![a](pics/a.png)\n\n![b](data:image/png;base64,AAAA)\n\n![c](./c.png)")
    expect(result.document.content).toHaveLength(3)
    expect(result.localImages).toEqual([])
    expect(result.unconverted).toEqual([
      { kind: "image_source", line: 1 },
      { kind: "image_source", line: 3 },
      { kind: "image_source", line: 5 },
    ])
  })

  test("an image beside text is not a block image", () => {
    const result = convert("see ![a](https://example.com/a.png)")
    expect(result.document.content).toEqual([p(text("see a"))])
    expect(result.unconverted).toEqual([{ kind: "image_in_text", line: 1 }])
  })

  test("two images in a paragraph are in text", () => {
    const result = convert("![a](https://example.com/a.png) ![b](https://example.com/b.png)")
    expect(result.document.content).toEqual([p(text("a b"))])
    expect(result.unconverted).toHaveLength(2)
  })

  test("a block image in a list item and in a quote", () => {
    const image = plainImage({ src: "https://example.com/a.png", alt: "a" })
    expect(blocksOf("- ![a](https://example.com/a.png)")[0]!.content![0]!.content).toEqual([image])
    expect(blocksOf("> ![a](https://example.com/a.png)")[0]!.content).toEqual([image])
  })
})
