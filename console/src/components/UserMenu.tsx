import { type ReactNode, useEffect, useState } from 'react'
import { Button, StatusLamp, cn } from '@bifrost/ui'
import { RefreshCw, User } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { usePlatformAuth } from '@/hooks/usePlatformAuth'
import {
  platformAuthAuthenticatedBadgeClass,
  platformAuthRoleBadgeClass,
} from '@/lib/platformAuthUi'
import { SIGN_IN_EVENT } from '@/lib/shell/signIn'
import { PhoneNotifications, useReportPushSubscription } from '@/pwa/PhoneNotifications'

export type UserMenuProps = {
  /** Ops platform-api health. */
  opsApiHealthy: boolean | undefined
  /** Refresh matrices / context / health. */
  onRefresh: () => void
  className?: string
  /**
   * Say "Sign in" on the trigger while not signed in, and open straight on the token field (the Loop frame: the way
   * in is on the bar, not inside a menu, ISSUE-117). The state word stays in the title and the menu.
   */
  signIn?: boolean
  /** How the page looks, where it has a choice of its own (the Lobby's themes). */
  look?: ReactNode
}

/** Shell User menu — session and shell health. */
export function UserMenu({
  opsApiHealthy,
  onRefresh,
  className,
  signIn = false,
  look,
}: UserMenuProps) {
  const [open, setOpen] = useState(false)
  const [showTokenForm, setShowTokenForm] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const { token, caps, capsLoading, capsError, setToken, signOut, refreshCapabilities } =
    usePlatformAuth()

  const role = (caps?.role ?? 'viewer').toLowerCase()
  const isAuthenticated = caps?.authenticated === true
  // The read failed and no role was read before it: the role is unknown. That is not a refused token. `Invalid` is
  // only for a sign-in the server answered about and did not recognize.
  const isUnreadable = capsError && caps == null
  const isInvalidToken = token !== '' && !isAuthenticated && !capsLoading && !isUnreadable
  const askSignIn = signIn && !isAuthenticated && !capsLoading
  useReportPushSubscription(isAuthenticated)

  // A page that could not read something signed out asks here (askToSignIn); only the menu that says Sign in answers.
  useEffect(() => {
    if (!askSignIn) return
    const onAsk = () => { setOpen(true); setShowTokenForm(true) }
    window.addEventListener(SIGN_IN_EVENT, onAsk)
    return () => window.removeEventListener(SIGN_IN_EVENT, onAsk)
  }, [askSignIn])

  function handleConnect() {
    const next = tokenInput.trim()
    if (next === '') return
    setToken(next)
    setTokenInput('')
    setShowTokenForm(false)
    queueMicrotask(() => refreshCapabilities())
  }

  function handleSignOut() {
    signOut()
    setShowTokenForm(false)
    queueMicrotask(() => refreshCapabilities())
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={next => {
        setOpen(next)
        if (next && askSignIn) setShowTokenForm(true)
        if (!next) {
          setShowTokenForm(false)
          setTokenInput('')
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            'h-7 shrink-0 gap-1.5 px-2',
            isAuthenticated &&
              'border-[color-mix(in_srgb,var(--color-env-dev)_45%,var(--border))]',
            className,
          )}
          title={
            isAuthenticated
              ? `User menu — ${role} · authenticated`
              : isUnreadable
                ? 'User menu — could not read the role; retrying'
                : isInvalidToken
                  ? 'User menu — invalid token'
                  : 'User menu — session and shell'
          }
          aria-label={askSignIn ? 'Sign in' : 'User menu'}
        >
          <User size={14} aria-hidden />
          {askSignIn ? (
            // The way in, said in words at the bar's own size, not a 9 px badge.
            <span className="text-sm font-semibold">Sign in</span>
          ) : (
            <span
              className={cn(
                'badge-ui max-w-[4.5rem] truncate text-[9px] uppercase leading-none',
                isAuthenticated
                  ? platformAuthRoleBadgeClass(role)
                  : 'platform-auth-badge--warn',
              )}
            >
              {capsLoading ? '…' : isAuthenticated ? role : isUnreadable ? 'Unknown' : isInvalidToken ? 'Invalid' : 'Guest'}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64" align="end" sideOffset={6}>
        <DropdownMenuLabel>Session</DropdownMenuLabel>
        <DropdownMenuGroup>
          <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5">
            <span className={`badge-ui ${platformAuthRoleBadgeClass(role)}`}>
              {isUnreadable ? 'unknown' : role}
            </span>
            {isAuthenticated ? (
              <span className={`badge-ui ${platformAuthAuthenticatedBadgeClass()}`}>
                Authenticated
              </span>
            ) : isUnreadable ? (
              <span className="badge-ui platform-auth-badge--warn">Role unreadable</span>
            ) : isInvalidToken ? (
              <span className="badge-ui platform-auth-badge--warn">Invalid token</span>
            ) : (
              <span className="badge-ui platform-auth-badge--warn">Token required</span>
            )}
          </div>
          {showTokenForm ? (
            <div
              className="flex flex-col gap-1.5 px-2 pb-1.5"
              onKeyDown={event => event.stopPropagation()}
            >
              <p className="m-0 text-[var(--text-dense-meta)] text-muted-foreground">
                Bearer token for operator or admin actuation routes.
              </p>
              <input
                type="password"
                value={tokenInput}
                onChange={event => setTokenInput(event.currentTarget.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') handleConnect()
                }}
                placeholder="Platform operator token…"
                className="platform-auth-bar__input w-full"
                autoFocus
              />
              <div className="flex justify-end gap-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setShowTokenForm(false)
                    setTokenInput('')
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="xs"
                  disabled={tokenInput.trim() === ''}
                  onClick={handleConnect}
                >
                  Connect
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5">
              <Button
                variant="outline"
                size="xs"
                onClick={() => setShowTokenForm(true)}
              >
                {isAuthenticated || token !== '' ? 'Change token' : 'Authenticate'}
              </Button>
              {isAuthenticated || token !== '' ? (
                <Button variant="outline" size="xs" onClick={handleSignOut}>
                  Sign out
                </Button>
              ) : null}
            </div>
          )}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuLabel>Phone notifications</DropdownMenuLabel>
        <DropdownMenuGroup>
          <PhoneNotifications signedIn={isAuthenticated} />
        </DropdownMenuGroup>
        {look ? <><DropdownMenuSeparator /><DropdownMenuLabel>Look</DropdownMenuLabel><DropdownMenuGroup>{look}</DropdownMenuGroup></> : null}

        <DropdownMenuSeparator />

        <DropdownMenuLabel>Shell</DropdownMenuLabel>
        <DropdownMenuGroup>
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-dense-caption)] text-muted-foreground">
              Ops API
              <StatusLamp
                value={
                  opsApiHealthy === true
                    ? 'ok'
                    : opsApiHealthy === false
                      ? 'fail'
                      : 'unknown'
                }
                kind="reach"
              />
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="gap-1"
              onClick={() => {
                onRefresh()
                setOpen(false)
              }}
            >
              <RefreshCw size={11} aria-hidden />
              Refresh
            </Button>
          </div>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
