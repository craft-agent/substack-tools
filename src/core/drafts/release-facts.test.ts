import { describe, expect, test } from "bun:test"
import { draftFact, emailFact, scheduledFact, wordsFact } from "./release-facts"
import type { Draft } from "./schemas"

describe("the Email fact", () => {
  test("says nobody, and that the post is on the web only, when no email is sent, whatever the rest says", () => {
    const nobody = { label: "Email", value: { text: "nobody; the post is on the web only" } }
    expect(emailFact(false, "everyone", 4200)).toEqual(nobody)
    expect(emailFact(false, "only_paid", null)).toEqual(nobody)
    expect(emailFact(false, null, 0)).toEqual(nobody)
  })

  test("says every email subscriber, and that their number could not be read, when it emails and there is no number", () => {
    const every = { label: "Email", value: { text: "every email subscriber; their number could not be read" } }
    expect(emailFact(true, "everyone", null)).toEqual(every)
    expect(emailFact(true, "only_paid", null)).toEqual(every)
    expect(emailFact(true, null, null)).toEqual(every)
  })

  test.each([["everyone"], [null]])("gives the number of email subscribers when the audience is %p", (audience) => {
    expect(emailFact(true, audience, 4200)).toEqual({
      label: "Email",
      value: { text: "{count} email subscribers", values: { count: 4200 } },
    })
    expect(emailFact(true, audience, 1).value).toEqual({ text: "{count} email subscriber", values: { count: 1 } })
    expect(emailFact(true, audience, 0).value).toEqual({ text: "{count} email subscribers", values: { count: 0 } })
  })

  test("says which audience narrows the number when it is another", () => {
    expect(emailFact(true, "only_paid", 4200)).toEqual({
      label: "Email",
      value: {
        text: "those of {count} email subscribers the audience {audience} reaches",
        values: { count: 4200, audience: "only_paid" },
      },
    })
    expect(emailFact(true, "founding", 1).value).toEqual({
      text: "those of {count} email subscriber the audience {audience} reaches",
      values: { count: 1, audience: "founding" },
    })
  })
})

describe("the Body fact of a release", () => {
  test("counts the words, as the tool's own template and the number as its value", () => {
    expect(wordsFact(42)).toEqual({ label: "Body", value: { text: "{words} words", values: { words: 42 } } })
    expect(wordsFact(1).value).toEqual({ text: "{words} word", values: { words: 1 } })
    expect(wordsFact(0).value).toEqual({ text: "{words} words", values: { words: 0 } })
  })
})

describe("the Scheduled for fact", () => {
  test("gives the time itself for one release", () => {
    expect(scheduledFact(["2026-12-20T08:00:00.000Z"])).toEqual({
      label: "Scheduled for",
      value: { text: "{when}", values: { when: "2026-12-20T08:00:00.000Z" } },
    })
  })

  test("counts the releases and gives the first time for several", () => {
    expect(scheduledFact(["2026-12-20T08:00:00.000Z", "2026-12-21T08:00:00.000Z"])).toEqual({
      label: "Scheduled for",
      value: {
        text: "{count} releases, the first at {when}",
        values: { count: 2, when: "2026-12-20T08:00:00.000Z" },
      },
    })
    expect(scheduledFact(["a", "b", "c"]).value).toEqual({
      text: "{count} releases, the first at {when}",
      values: { count: 3, when: "a" },
    })
  })
})

describe("the Draft fact", () => {
  const draft = (title: string | null): Draft => ({ id: 7, title }) as Draft

  test("names the title and the id, or says the draft is untitled", () => {
    expect(draftFact(draft("A title"))).toEqual({
      label: "Draft",
      value: { text: "{title} (id {id})", values: { title: "A title", id: 7 } },
    })
    expect(draftFact(draft(null))).toEqual({
      label: "Draft",
      value: { text: "(untitled) (id {id})", values: { id: 7 } },
    })
  })
})
