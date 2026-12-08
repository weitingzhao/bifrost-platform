# brief

Adding a block (a widget) for your line: [ADDING-A-BLOCK.md](ADDING-A-BLOCK.md).

The Console's `#brief` page, and also the code behind the MCP tool `get_brief`:
`mcp/platform` loads these modules with `tsx`. That loader does not know the
Console's `@/` alias.

- Runtime imports in this directory use relative paths
  (`../../lib/delivery/releaseWindowWords`), never `@/…`.
- Type-only imports (`import type … from '@/…'`) are erased and may use the alias.
- `BriefPage.tsx` and the drawing components are not loaded by the MCP and may
  use the alias.

Check: `cd mcp/platform && node --import tsx --test src/briefTool.test.ts`.

Incident: 4d66d2ed7 imported `@/lib/…` at runtime; `get_brief` failed with
`ERR_MODULE_NOT_FOUND`; fixed in 8e55474d1 (2026-12-04).
