import { describe, expect, it } from 'vitest'
import { parseError } from '../client'

// Loop Overview on PROD, 2026-12-05 (10-cockpit/I1): a 502 from the gateway reached the page's answer as nginx's whole
// HTML page, because the telemetry reads put the raw body into the error. An error line keeps a JSON error or one short
// plain line, never markup.

const NGINX_502 = '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n<!-- a padding to disable MSIE and Chrome friendly error page -->'

describe('parseError', () => {
  it('drops an HTML error page and keeps the status', async () => {
    const e = await parseError('telemetry alerts', new Response(NGINX_502, { status: 502 }))
    expect(e.message).toBe('telemetry alerts: HTTP 502')
  })

  it('keeps one short plain line', async () => {
    const e = await parseError('telemetry alerts', new Response('prometheus unavailable\n', { status: 503 }))
    expect(e.message).toBe('telemetry alerts: HTTP 503 — prometheus unavailable')
  })

  it('reads the JSON error as before', async () => {
    const e = await parseError('x', new Response(JSON.stringify({ error: 'bad', hint: 'try later' }), { status: 400 }))
    expect(e.message).toBe('x: bad — try later')
  })
})
