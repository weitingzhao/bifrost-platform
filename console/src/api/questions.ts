import type { AssessmentSnapshot } from '@/api/assessment'
import { serverFetch } from '@/api/serverContact'
import { actionLink, type ActionLinkView } from '@/api/agentProgress'
import { operatorToken } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import { containsSignInData, signInSafeError } from '@/lib/signInError'

/**
 * Owner questions. Shapes follow
 * api/internal/questions/testdata/contract/*.json.
 * A field of the wrong type makes that record unreadable: callers get a
 * reason, never a throw into the page and never a stand-in that looks healthy.
 *
 * Every question route requires X-Bifrost-Session. Reads and the answer post
 * send the fixed label below. That header is self-reported, so a record can
 * name the same session. The page and the row do not use `mine`.
 */
const QUESTION_SESSION = 'owner-console'

const QUESTION_ID_PATTERN = /^q_[0-9a-f]{16}$/

const QUESTION_STATUSES = ['open', 'answered', 'withdrawn', 'expired'] as const

export type QuestionStatus = (typeof QUESTION_STATUSES)[number]

export type QuestionOption = {
  key: string
  label: string
  detail?: string
}

export type QuestionRead = {
  at: string
  session: string
  principal: string
}

/** The Owner's reply. `approval` is the server's constant, not a grant. */
export type QuestionAnswer = {
  option?: string
  text?: string
  by: string
  at: string
  channel: string
  approval: boolean
  read?: QuestionRead
}

export type QuestionWithdrawal = {
  session: string
  principal: string
  at: string
  reason: string
}

export type Question = {
  assessment?: AssessmentSnapshot
  id: string
  number: number
  status: QuestionStatus
  requester: string
  requester_principal?: string
  requester_thread?: string
  work_id?: string
  /** A decision card: which of the Owner's three duties this is (goal, rule, irreversible). */
  owner_duty?: string
  /** A decision card: the agent runtime task it is about. */
  task_id?: string
  title: string
  body?: string
  options: QuestionOption[]
  recommended?: string
  allow_text: boolean
  urgency: string
  meanwhile: string
  link?: string
  link_text?: string
  created_at: string
  expires_at: string
  answer?: QuestionAnswer
  withdrawal?: QuestionWithdrawal
  mine?: boolean
}

export type QuestionFailure = { ok: false; reason: string }

export type QuestionRecordResult = { ok: true; question: Question } | QuestionFailure

export type QuestionListResult = { ok: true; questions: Question[] } | QuestionFailure

/**
 * HTTP error whose message is words, never a raw JSON object.
 * `parsed` is true only when the body was JSON. A 4xx that did not parse is
 * not an explicit rejection.
 */
export class QuestionHttpError extends Error {
  readonly status: number
  readonly answer: QuestionAnswer | null
  readonly recordStatus: string | null
  readonly parsed: boolean

  constructor(
    message: string,
    status: number,
    answer: QuestionAnswer | null,
    recordStatus: string | null,
    parsed = false,
  ) {
    super(message)
    this.name = 'QuestionHttpError'
    this.status = status
    this.answer = answer
    this.recordStatus = recordStatus
    this.parsed = parsed
  }
}

const REFUSED_HASH = new Set(['approvals', 'maintenance', 'questions'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

function fail(reason: string): QuestionFailure {
  return { ok: false, reason }
}

/** Optional string. A missing key is fine. Null or any other type fails the record. */
function optionalString(raw: Record<string, unknown>, key: string): string | undefined | QuestionFailure {
  if (!(key in raw)) return undefined
  if (typeof raw[key] !== 'string') return fail(`questions: ${key} is not text`)
  return raw[key] as string
}

function requiredString(raw: Record<string, unknown>, key: string): string | QuestionFailure {
  if (typeof raw[key] !== 'string') return fail(`questions: ${key} is not text`)
  return raw[key] as string
}

function isFailure(value: unknown): value is QuestionFailure {
  return isRecord(value) && value.ok === false && typeof value.reason === 'string'
}

function parseOption(value: unknown): QuestionOption | QuestionFailure {
  if (!isRecord(value)) return fail('questions: option is not a record')
  const key = requiredString(value, 'key')
  if (isFailure(key)) return key
  const label = requiredString(value, 'label')
  if (isFailure(label)) return label
  const detail = optionalString(value, 'detail')
  if (isFailure(detail)) return detail
  const option: QuestionOption = { key, label }
  if (detail != null && detail !== '') option.detail = detail
  return option
}

function parseOptions(value: unknown): QuestionOption[] | QuestionFailure {
  if (!Array.isArray(value)) return fail('questions: options is not a list')
  const options: QuestionOption[] = []
  for (const item of value) {
    const option = parseOption(item)
    if (isFailure(option)) return option
    options.push(option)
  }
  return options
}

function parseRead(value: unknown): QuestionRead | undefined | QuestionFailure {
  if (value == null) return undefined
  if (!isRecord(value)) return fail('questions: answer.read is not a record')
  const at = requiredString(value, 'at')
  if (isFailure(at)) return at
  const session = requiredString(value, 'session')
  if (isFailure(session)) return session
  const principal = requiredString(value, 'principal')
  if (isFailure(principal)) return principal
  return { at, session, principal }
}

/** An answer object from a question or from a 409 body. Wrong types fail. */
function parseQuestionAnswer(value: unknown): QuestionAnswer | QuestionFailure {
  if (!isRecord(value)) return fail('questions: answer is not a record')
  const by = requiredString(value, 'by')
  if (isFailure(by)) return by
  const at = requiredString(value, 'at')
  if (isFailure(at)) return at
  const channel = requiredString(value, 'channel')
  if (isFailure(channel)) return channel
  if (typeof value.approval !== 'boolean') return fail('questions: answer.approval is not a boolean')
  const option = optionalString(value, 'option')
  if (isFailure(option)) return option
  const text = optionalString(value, 'text')
  if (isFailure(text)) return text
  const read = parseRead(value.read)
  if (isFailure(read)) return read
  const answer: QuestionAnswer = { by, at, channel, approval: value.approval }
  if (option != null && option !== '') answer.option = option
  if (text != null && text !== '') answer.text = text
  if (read != null) answer.read = read
  return answer
}

function parseWithdrawal(value: unknown): QuestionWithdrawal | undefined | QuestionFailure {
  if (value == null) return undefined
  if (!isRecord(value)) return fail('questions: withdrawal is not a record')
  const session = requiredString(value, 'session')
  if (isFailure(session)) return session
  const principal = requiredString(value, 'principal')
  if (isFailure(principal)) return principal
  const at = requiredString(value, 'at')
  if (isFailure(at)) return at
  const reason = requiredString(value, 'reason')
  if (isFailure(reason)) return reason
  return { session, principal, at, reason }
}

function parseDelivery(value: unknown): QuestionFailure | undefined {
  if (!isRecord(value)) return fail('questions: delivery is not a record')
  for (const key of ['kind', 'channel', 'target', 'error']) {
    const parsed = optionalString(value, key)
    if (isFailure(parsed)) return parsed
  }
  const at = requiredString(value, 'at')
  if (isFailure(at)) return at
  const result = requiredString(value, 'result')
  if (isFailure(result)) return result
  return undefined
}

function parseDeliveries(value: unknown): QuestionFailure | undefined {
  if (!Array.isArray(value)) return fail('questions: deliveries is not a list')
  for (const item of value) {
    const parsed = parseDelivery(item)
    if (parsed != null) return parsed
  }
  return undefined
}

/** One question object, as GET /api/v1/questions/{id} returns it. */
export function parseQuestion(value: unknown): QuestionRecordResult {
  if (!isRecord(value)) return fail('questions: record is not an object')
  if (typeof value.id !== 'string' || !QUESTION_ID_PATTERN.test(value.id)) {
    return fail('questions: id is not a question id')
  }
  if (typeof value.number !== 'number' || !Number.isInteger(value.number)) {
    return fail('questions: number is not an integer')
  }
  if (typeof value.status !== 'string' || !(QUESTION_STATUSES as readonly string[]).includes(value.status)) {
    return fail('questions: status is not a question status')
  }
  const requester = requiredString(value, 'requester')
  if (isFailure(requester)) return requester
  const title = requiredString(value, 'title')
  if (isFailure(title)) return title
  const urgency = requiredString(value, 'urgency')
  if (isFailure(urgency)) return urgency
  const meanwhile = requiredString(value, 'meanwhile')
  if (isFailure(meanwhile)) return meanwhile
  if (typeof value.allow_text !== 'boolean') return fail('questions: allow_text is not a boolean')
  const created = requiredString(value, 'created_at')
  if (isFailure(created)) return created
  const expires = requiredString(value, 'expires_at')
  if (isFailure(expires)) return expires
  const options = 'options' in value ? parseOptions(value.options) : []
  if (isFailure(options)) return options
  const principal = optionalString(value, 'requester_principal')
  if (isFailure(principal)) return principal
  const thread = optionalString(value, 'requester_thread')
  if (isFailure(thread)) return thread
  const workId = optionalString(value, 'work_id')
  if (isFailure(workId)) return workId
  const ownerDuty = optionalString(value, 'owner_duty')
  if (isFailure(ownerDuty)) return ownerDuty
  const taskId = optionalString(value, 'task_id')
  if (isFailure(taskId)) return taskId
  const body = optionalString(value, 'body')
  if (isFailure(body)) return body
  const recommended = optionalString(value, 'recommended')
  if (isFailure(recommended)) return recommended
  const link = optionalString(value, 'link')
  if (isFailure(link)) return link
  const linkText = optionalString(value, 'link_text')
  if (isFailure(linkText)) return linkText
  let answer: QuestionAnswer | undefined
  if (value.answer != null) {
    const parsed = parseQuestionAnswer(value.answer)
    if (isFailure(parsed)) return parsed
    answer = parsed
  }
  const withdrawal = parseWithdrawal(value.withdrawal)
  if (isFailure(withdrawal)) return withdrawal
  for (const key of ['idempotency_key', 'request_fp', 'question_fp']) {
    const parsed = optionalString(value, key)
    if (isFailure(parsed)) return parsed
  }
  if ('deliveries' in value) {
    const deliveries = parseDeliveries(value.deliveries)
    if (deliveries != null) return deliveries
  }
  if ('mine' in value && typeof value.mine !== 'boolean') return fail('questions: mine is not a boolean')
  const question: Question = {
    assessment: isRecord(value.assessment) ? value.assessment as AssessmentSnapshot : undefined,
    id: value.id,
    number: value.number,
    status: value.status as QuestionStatus,
    requester,
    title,
    options,
    allow_text: value.allow_text,
    urgency,
    meanwhile,
    created_at: created,
    expires_at: expires,
  }
  if (principal != null && principal !== '') question.requester_principal = principal
  if (thread != null && thread !== '') question.requester_thread = thread
  if (workId != null && workId !== '') question.work_id = workId
  if (ownerDuty != null && ownerDuty !== '') question.owner_duty = ownerDuty
  if (taskId != null && taskId !== '') question.task_id = taskId
  if (body != null && body !== '') question.body = body
  if (recommended != null && recommended !== '') question.recommended = recommended
  if (link != null && link !== '') question.link = link
  if (linkText != null && linkText !== '') question.link_text = linkText
  if (answer != null) question.answer = answer
  if (withdrawal != null) question.withdrawal = withdrawal
  if (value.mine === true) question.mine = true
  return { ok: true, question }
}

/** `{ questions: [...] }` — the list and inbox envelope. */
export function parseQuestionList(value: unknown): QuestionListResult {
  if (!isRecord(value) || !Array.isArray(value.questions)) {
    return fail('questions: unexpected list shape')
  }
  const questions: Question[] = []
  for (const item of value.questions) {
    const parsed = parseQuestion(item)
    if (!parsed.ok) return parsed
    questions.push(parsed.question)
  }
  return { ok: true, questions }
}

function recordStatusOf(value: unknown): string | null {
  if (!isRecord(value) || typeof value.status !== 'string') return null
  return value.status
}

/**
 * Words for an error body. Extra fields (the stored answer, the status) are
 * named in the sentence. The object itself is never the message.
 */
export function questionErrorMessage(body: unknown, status: number): {
  message: string
  answer: QuestionAnswer | null
  recordStatus: string | null
} {
  const fallback = `HTTP ${status}`
  if (!isRecord(body)) return { message: fallback, answer: null, recordStatus: null }
  const head = typeof body.error === 'string' && body.error.trim() !== '' ? body.error.trim() : fallback
  const recordStatus = recordStatusOf(body)
  let answer: QuestionAnswer | null = null
  const parts = [head]
  if (recordStatus != null && recordStatus !== head) parts.push(recordStatus)
  if ('answer' in body && body.answer != null) {
    const parsed = parseQuestionAnswer(body.answer)
    if (isFailure(parsed)) {
      parts.push('The stored answer could not be read.')
    } else {
      answer = parsed
      parts.push(storedAnswerWords(parsed))
    }
  }
  return { message: parts.join(' — '), answer, recordStatus }
}

/** The stored reply in words: the option key, then the text. */
export function storedAnswerWords(answer: QuestionAnswer): string {
  const option = answer.option ?? ''
  const text = answer.text ?? ''
  if (option !== '' && text !== '') return `${option} — ${text}`
  if (option !== '') return option
  if (text !== '') return text
  return 'an answer with no option and no text'
}

async function readError(response: Response, token: string): Promise<QuestionHttpError> {
  let body: unknown
  let parsed = false
  try {
    body = await response.json()
    parsed = true
  } catch {
    body = null
  }
  const message = questionErrorMessage(body, response.status)
  const rawError = `${JSON.stringify(body)} ${message.message}`
  if (containsSignInData(rawError, token)) {
    return new QuestionHttpError(signInSafeError(rawError, token, response.status), response.status, null, null, parsed)
  }
  return new QuestionHttpError(message.message, response.status, message.answer, message.recordStatus, parsed)
}

function readHeaders(token: string): Headers {
  const headers = new Headers()
  headers.set('X-Bifrost-Session', QUESTION_SESSION)
  if (token !== '') headers.set('Authorization', `Bearer ${token}`)
  return headers
}

/** `token` is the sign-in at the moment the read was asked for (taken before any wait), so an error hides the bearer it went with. */
async function questionsRead(path: string, token = operatorToken()): Promise<Response> {
  let response: Response
  try {
    response = await serverFetch(path, { headers: readHeaders(token) })
  } catch (error) {
    if (error instanceof Error) error.message = signInSafeError(error.message, token)
    throw error
  }
  if (!response.ok) throw await readError(response, token)
  return response
}

/** The session label the engine passes on to the platform for its questions reads (forwardSession). */
const ENGINE_SESSION = { 'X-Bifrost-Session': QUESTION_SESSION }

/** `open`, `unread`, `all`, or one status. A bad envelope throws; it is not an empty list. */
export async function fetchQuestionList(status: string): Promise<Question[]> {
  const token = operatorToken()
  const value = await readThroughEngine<unknown>('agents', 'questions', { status }, async () =>
    (await questionsRead(`/api/v1/questions?status=${encodeURIComponent(status)}`, token)).json(), undefined, ENGINE_SESSION)
  const parsed = parseQuestionList(value)
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.questions
}

export async function fetchQuestion(id: string): Promise<Question> {
  const token = operatorToken()
  const value = await readThroughEngine<unknown>('agents', 'question', { id }, async () =>
    (await questionsRead(`/api/v1/questions/${encodeURIComponent(id)}`, token)).json(), undefined, ENGINE_SESSION)
  const parsed = parseQuestion(value)
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.question
}

/**
 * Body of POST .../answer. Keys match answer-request.json (`channel`, `option`);
 * `text` is added only when this reply includes words.
 */
export function answerRequestBody(option: string, text: string): { channel: 'console'; option: string; text?: string } {
  const body: { channel: 'console'; option: string; text?: string } = { channel: 'console', option }
  if (text !== '') body.text = text
  return body
}

export type PostedAnswer = {
  id: string
  status: QuestionStatus
  answer: QuestionAnswer
}

/**
 * `answer-response.json` is not a full question. It carries the id, the status,
 * and the answer that was stored.
 */
function parsePostedAnswer(value: unknown): { ok: true; posted: PostedAnswer } | QuestionFailure {
  if (!isRecord(value)) return fail('questions: answer response is not an object')
  if (typeof value.id !== 'string' || !QUESTION_ID_PATTERN.test(value.id)) {
    return fail('questions: id is not a question id')
  }
  if (typeof value.status !== 'string' || !(QUESTION_STATUSES as readonly string[]).includes(value.status)) {
    return fail('questions: status is not a question status')
  }
  const answer = parseQuestionAnswer(value.answer)
  if (isFailure(answer)) return answer
  return { ok: true, posted: { id: value.id, status: value.status as QuestionStatus, answer } }
}

/** Admin token from the top-right sign-in. */
export async function postQuestionAnswer(id: string, option: string, text: string, token = operatorToken()): Promise<PostedAnswer> {
  const headers = new Headers()
  headers.set('Content-Type', 'application/json')
  headers.set('X-Bifrost-Session', QUESTION_SESSION)
  if (token !== '') headers.set('Authorization', `Bearer ${token}`)
  const response = await serverFetch(`/api/v1/questions/${encodeURIComponent(id)}/answer`, {
    method: 'POST',
    headers,
    body: JSON.stringify(answerRequestBody(option, text)),
  })
  if (!response.ok) throw await readError(response, token)
  const parsed = parsePostedAnswer(await response.json())
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.posted
}

/** A relative link resolves on the console it is read on; outside a page there is none, and only an absolute link parses. */
const linkBase = (): string | undefined => (typeof window !== 'undefined' ? window.location.origin + '/' : undefined)

/** WHATWG parse. A hash or a relative link is resolved on the console host so the fragment is real. */
function parseConsoleLink(raw: string): { url: URL; hashOnly: boolean } | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  try {
    if (/^[a-zA-Z][a-zA-Z+\-.]*:/.test(trimmed)) return { url: new URL(trimmed), hashOnly: false }
    return { url: new URL(trimmed, linkBase()), hashOnly: trimmed.startsWith('#') }
  } catch {
    return null
  }
}

function cutQuery(segment: string): string {
  const query = segment.indexOf('?')
  return query >= 0 ? segment.slice(0, query) : segment
}

function decodeOnce(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function slash(value: string): string {
  return value.replaceAll('\\', '/')
}

/**
 * Percent-decode until the value stops changing, at most three changes.
 * `\` is `/` after every pass. Still changing after that → null (refused).
 */
function decodeFixed(value: string): string | null {
  let current = slash(value)
  let changes = 0
  for (;;) {
    const next = slash(decodeOnce(current))
    if (next === current) return current
    changes += 1
    if (changes > 3) return null
    current = next
  }
}

/**
 * Page name: a second `#` anywhere in the segment is refused before the cut
 * at `?`. Decode to a fixed point and treat `\` as `/` before the name is
 * compared. Leading and trailing slashes are not part of the name.
 */
function pageName(segment: string): { name: string; refused: boolean } {
  if (segment.includes('#')) return { name: '', refused: true }
  const decoded = decodeFixed(segment)
  if (decoded == null || decoded.includes('#')) return { name: '', refused: true }
  const name = cutQuery(decoded).replace(/^\/+|\/+$/g, '').trim().toLowerCase()
  return { name, refused: false }
}

function refusedTarget(url: URL): boolean {
  const hashBody = url.hash.startsWith('#') ? url.hash.slice(1) : ''
  if (hashBody !== '') {
    const hash = pageName(hashBody)
    if (hash.refused || REFUSED_HASH.has(hash.name)) return true
  }
  const parts = url.pathname.split('/').filter(part => part !== '')
  const last = parts.length > 0 ? (parts[parts.length - 1] ?? '') : ''
  if (last === '') return false
  const path = pageName(last)
  return path.refused || REFUSED_HASH.has(path.name)
}

function hrefFromParsed(parsed: { url: URL; hashOnly: boolean }): string {
  if (parsed.hashOnly) return parsed.url.hash
  parsed.url.username = ''
  parsed.url.password = ''
  return parsed.url.href
}

/**
 * True when the parsed hash or the last path segment names the approvals page,
 * its old alias, or the questions page. The check uses the URL parser's result.
 */
export function questionLinkRefused(raw: string): boolean {
  const parsed = parseConsoleLink(raw)
  if (parsed == null) return false
  return refusedTarget(parsed.url)
}

/**
 * The refusal check and the href are the same parsed URL. A refused target is
 * text. Anything else follows `actionLink`, using that parsed href.
 */
export function questionLink(link: string, linkText?: string): ActionLinkView {
  const raw = link.trim()
  if (raw === '') return { kind: 'text', text: linkText ?? '' }
  const label = linkText?.trim() ?? ''
  const parsed = parseConsoleLink(raw)
  if (parsed == null) return { kind: 'text', text: label !== '' ? label : raw }
  if (refusedTarget(parsed.url)) return { kind: 'text', text: label !== '' ? label : raw }
  return actionLink({ text: linkText ?? '', link: hrefFromParsed(parsed), link_text: linkText })
}

/** `Q12` from the server's integer. */
export function questionNumberLabel(number: number): string {
  return `Q${number}`
}

/**
 * The option a question recommends and why (its detail), as one line: a blocked task's card says why
 * the runtime's rules recommend it (blockedrecommend.go). Null when it recommends none.
 */
/** The agent runtime's own session: the cards it asks (questions.RuntimeSession). */
export const RUNTIME_REQUESTER = 'agentrt'

/** An option as a line names it: its label, or its key when the question has no such option. */
export function optionLabel(question: Pick<Question, 'options'>, key: string): string {
  return question.options.find(o => o.key === key)?.label ?? key
}

export function recommendedLine(question: Pick<Question, 'options' | 'recommended'>): string | null {
  const option = question.options.find(o => o.key === question.recommended)
  if (option == null) return null
  return option.detail != null && option.detail !== '' ? `Recommended: ${option.label} — ${option.detail}` : `Recommended: ${option.label}`
}
