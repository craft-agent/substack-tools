/** Types for the markdown-it plugins that ship none. Each default export is a plugin to hand to `MarkdownIt.use`. */

declare module "markdown-it-footnote" {
  /** The plugin that reads `[^label]` references, `[^label]:` definitions and `^[inline]` notes. */
  const footnote: (md: import("markdown-it").MarkdownIt) => void
  export default footnote
}

declare module "markdown-it-sub" {
  /** The plugin that reads `~text~` as subscript. */
  const subscript: (md: import("markdown-it").MarkdownIt) => void
  export default subscript
}

declare module "markdown-it-sup" {
  /** The plugin that reads `^text^` as superscript. */
  const superscript: (md: import("markdown-it").MarkdownIt) => void
  export default superscript
}

declare module "markdown-it-container" {
  /** What a container may be told: the marker character, how to tell its name, and how to render it. */
  export type ContainerOptions = {
    marker?: string
    validate?: (params: string, markup: string) => boolean
    render?: (
      tokens: import("markdown-it").Token[],
      index: number,
      options: import("markdown-it").MarkdownItOptions,
      env: import("markdown-it").Env,
      renderer: import("markdown-it").Renderer,
    ) => string
  }
  /** The plugin that reads `:::name … :::` as a block named `name`, which makes `container_<name>_open` and `_close` tokens. */
  const container: (md: import("markdown-it").MarkdownIt, name: string, options?: ContainerOptions) => void
  export default container
}
