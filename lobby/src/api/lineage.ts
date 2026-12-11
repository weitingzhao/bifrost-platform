/** GET /api/v1/lineage — agent threads and the commits they stamped (commit trailers on the Gitea mirror). */

export type LineageLandedBy = 'sha' | 'change_id' | 'subject'

/** First recorded release in one lane/env that contained a commit. */
export type LineageReach = {
  lane: string
  env: string
  run: string
  at: string
  /** true: the run rolled out to a running environment; false: an image build deployed later. */
  deploys: boolean
}

export type LineageReleaseHead = {
  lane: string
  env: string
  run: string
  at: string
  deploys: boolean
  repos: Record<string, string>
}

export type LineageCommit = {
  repo: string
  sha: string
  subject: string
  at: string
  session?: string
  transcript?: string
  change_id?: string
  /** Agentrt-Task: the agent runtime task an agentd attempt pushed it for. */
  task?: string
  /** "main" (default branch) or the branch the commit was found on. */
  ref: string
  landed: boolean
  landed_sha?: string
  landed_by?: LineageLandedBy
  reached?: LineageReach[]
}

export type LineageThread = {
  /** Empty: commits with a Change-Id but no session trailer (Cursor, manual). */
  session: string
  /** Human name: set by hand ("manual") or the session title synced from its transcripts ("transcript"). */
  title?: string
  title_source?: 'manual' | 'transcript'
  transcripts: string[]
  link?: string
  first_at: string
  last_at: string
  commit_count: number
  landed: number
  /** commits per "lane/env" they reached */
  reached: Record<string, number>
  repos: { repo: string; commits: LineageCommit[] }[]
}

export type LineageCoverage = {
  repo: string
  main_commits: number
  with_session: number
  with_change_id: number
  agent_no_lineage: number
  branches: number
  /** when Gitea last fetched this repo from GitHub (mirrors only) */
  mirror_updated?: string
  /** a delivery repository Gitea holds as its own, not a pull mirror (CUT-gitea-primary 0d) */
  primary?: boolean
}

/** the mirror fetch a build asked for before scanning (absent when one ran under 2 min ago) */
export type LineageMirrorSync = {
  requested_at: string
  settled: boolean
  /** still fetching when the scan started: read at their previous state */
  pending?: string[]
  errors?: string[]
}

export type LineageGraphCommit = {
  sha: string
  subject: string
  at: string
  session?: string
  change_id?: string
  task?: string
  /** Claude co-author line but no session trailer (agent work before the hooks). */
  agent?: boolean
  /** branch commits: how the change reached the default branch ("" / absent = not yet) */
  landed_sha?: string
  landed_by?: LineageLandedBy
}

export type LineageGraphMarker = {
  lane: string
  env: string
  run: string
  at: string
  deploys: boolean
  /** default-branch commit the release built */
  sha: string
}

export type LineageRepoGraph = {
  repo: string
  default: string
  /** default branch in the window, newest first */
  main: LineageGraphCommit[]
  /** branches with at least one change not on the default branch */
  /** fork_sha: parent of the branch's oldest commit in the window (where it left the default branch) */
  /** status: open = a change on it is on the default branch in no form; superseded = every such change is an agentd
   *  attempt for a task another attempt landed (an orphan). Absent from an older server: treat as open. */
  branches: { name: string; commits: LineageGraphCommit[]; fork_sha?: string; status?: LineageBranchKind }[]
  /** releases that built a default-branch commit in the window, newest first */
  markers: LineageGraphMarker[]
  /** branches read in the window by kind; landed (on main in another form) and even (nothing ahead) are not lanes */
  branch_counts?: Partial<Record<LineageBranchKind | 'landed' | 'even', number>>
}

export type LineageBranchKind = 'open' | 'superseded'

export type LineageResponse = {
  generated_at: string
  since: string
  days: number
  reachability: 'ok' | 'degraded' | 'fail' | 'unknown'
  threads: LineageThread[]
  coverage: LineageCoverage[]
  /** latest recorded release per lane/env */
  releases: LineageReleaseHead[]
  releases_error?: string
  /** only with graph=true */
  graph?: LineageRepoGraph[]
  mirror_sync?: LineageMirrorSync
  errors: string[]
}
