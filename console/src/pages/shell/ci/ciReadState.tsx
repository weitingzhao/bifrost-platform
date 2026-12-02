import { ViewState } from '@bifrost/ui'
import { isSignedOut } from './ciStatusWords'

/*
 * Work > CI: how a region that has nothing to show says so. A read that
 * failed is red with Retry; one that failed only because nobody is signed in is grey (it is not a fault of CI);
 * loading is the library's skeleton. The sentence the region used to say is kept whole as the detail, wrapping on a
 * phone instead of being cut.
 */

/** The strip's one-line cut is lifted: the reason wraps, and Retry keeps a 40px target. */
const WRAP = 'flex-wrap py-2 [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:[overflow-wrap:anywhere] [&_button]:min-h-10'

/**
 * A region whose read failed: `title` names the thing (`Couldn't read the CI runs`), `sentence` is the full reason.
 * Signed out, it is a grey "Sign in to read" with the same sentence and no Retry.
 */
export function ReadFailed({ title, sentence, error, onRetry, block = false }: {
  title: string
  sentence: string
  error: unknown
  onRetry?: () => void
  /** The region's whole body (a block) rather than a line over it (a strip). */
  block?: boolean
}) {
  const signedOut = isSignedOut(error)
  return (
    <ViewState
      kind={signedOut ? 'signedout' : 'failed'}
      layout={block ? 'block' : 'strip'}
      title={signedOut ? 'Sign in to read' : title}
      detail={sentence}
      actionLabel={signedOut ? '' : 'Retry'}
      onAction={signedOut ? undefined : onRetry}
      className={block ? undefined : WRAP}
    />
  )
}

/** The last copy is shown and a refresh failed: an amber line over it. */
export function ReadStale({ sentence, onRetry }: { sentence: string; onRetry?: () => void }) {
  return <ViewState kind="stale" detail={sentence} onAction={onRetry} className={WRAP} />
}

/** First read of a region. */
export function ReadLoading({ what, rows = 3 }: { what: string; rows?: number }) {
  return <ViewState kind="loading" title={`Loading ${what}`} rows={rows} cols={3} />
}

/** A read that answered and has nothing: grey, with what is empty. */
export function ReadEmpty({ sentence }: { sentence: string }) {
  return <ViewState kind="empty" layout="strip" title={sentence} className={WRAP} />
}
