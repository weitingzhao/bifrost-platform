// CI runs these tests on Node 20 (.nvmrc). From Node 22 on, Node has its own
// localStorage and sessionStorage globals; without --localstorage-file they
// are objects with no getItem. Vitest's jsdom environment does not replace a
// global that already exists, so on a newer local Node every test that goes
// through authedFetch failed with "window.localStorage.getItem is not a
// function" while CI stayed green (5 tests on Node 25.2, 2026-11-12).
// Hand the two names back to jsdom's storages when that has happened.
const dom = (globalThis as { jsdom?: { window: Record<string, unknown> } }).jsdom

function usable(name: string): boolean {
  try {
    return typeof (globalThis as unknown as Record<string, Storage | undefined>)[name]?.getItem === 'function'
  } catch {
    return false
  }
}

if (dom != null) {
  for (const name of ['localStorage', 'sessionStorage']) {
    if (!usable(name)) {
      Object.defineProperty(globalThis, name, { configurable: true, get: () => dom.window[name] })
    }
  }
} else {
  // A node-environment file sees no storage on CI's Node 20; take Node's own
  // away here too, so a .test.ts that needs one fails locally as it does in CI
  // and gets its // @vitest-environment jsdom line (6 files, 2026-12-03).
  for (const name of ['localStorage', 'sessionStorage']) {
    delete (globalThis as Record<string, unknown>)[name]
  }
}

export {}
