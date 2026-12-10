const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' })
/** The operator's day as 2026-12-10. Not the en-CA format, which gives this where it is known: a Node built with English
 *  alone (the image the lobby-check CronJob runs) has no en-CA and answers 12/10/2026. */
export const ctDate = (t: number | string | Date): string => { const p = Object.fromEntries(CT.formatToParts(new Date(t)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}` }
