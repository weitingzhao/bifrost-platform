import { Check, Moon, Sun } from 'lucide-react'
import { rolesOf } from './theme'
import { chooseTheme, useThemes } from './themes'
import './theme.css'

/** The themes, the one on ticked; one that was not loaded, and why. */
export function ThemeMenu() {
  const { themes, refused, on } = useThemes()
  return (
    <div className="th-menu" role="group" aria-label="Theme" data-testid="theme-menu">
      {themes.map(t => {
        const r = rolesOf(t)
        return (
          <button key={t.id} type="button" role="menuitemradio" aria-checked={t.id === on?.id} data-theme-id={t.id} onClick={() => chooseTheme(t.id)}>
            {t.own ? (t.mode === 'dark' ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />) : <i aria-hidden="true" style={{ background: `linear-gradient(135deg, ${r.ground} 50%, ${r.accent} 50%)` }} />}<span>{t.name}</span>{t.id === on?.id ? <Check className="th-on" aria-hidden="true" /> : null}
          </button>
        )
      })}
      {refused.map(r => <p key={r.name} data-testid="theme-refused">{r.name} is not loaded: {r.why}.</p>)}
    </div>
  )
}
