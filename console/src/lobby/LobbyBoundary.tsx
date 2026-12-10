import { Component, type ReactNode } from 'react'

/** Outermost: whatever throws below it is said on the page instead of a white screen. */
export class LobbyBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
  }

  render() {
    if (this.state.error == null) return this.props.children
    return (
      <main role="alert" className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-3 bg-background p-4 text-foreground">
        <h1 className="m-0 text-lg font-semibold">The Lobby stopped drawing this page</h1>
        <pre className="m-0 whitespace-pre-wrap break-words text-xs">{`${this.state.error}\nat ${window.location.hash || '/'}`}</pre>
        <button type="button" className="h-11 cursor-pointer self-start rounded-[var(--control-radius)] border px-4 text-sm" onClick={() => window.location.reload()}>Reload</button>
      </main>
    )
  }
}
