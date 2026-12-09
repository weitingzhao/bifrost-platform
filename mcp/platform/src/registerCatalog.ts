import { REPO, SHA } from './toolSchemas.js'
import { z } from 'zod'
import { jsonResult, platformGet } from './platformClient.js'
import { CATALOG_INDEX_PATH, GET_CATALOG_INDEX_DESCRIPTION, GET_OWNER_DESCRIPTION, GET_UNPERCEIVED_DESCRIPTION, ownerPath, unperceivedPath, CATALOG_STATUS_PATH, GET_DOMAIN_STATUS_DESCRIPTION, domainPath, GET_DOMAIN_DESCRIPTION, packageUsersPath, GET_PACKAGE_USERS_DESCRIPTION, taskPath, FIND_BY_TASK_DESCRIPTION, SEATS_PATH, GET_SEATS_DESCRIPTION, uiBlocksPath, GET_UI_BLOCKS_DESCRIPTION, seatCardPath, GET_SEAT_CARD_DESCRIPTION, REPOSITORIES_PATH, GET_CATALOG_REPOSITORIES_DESCRIPTION, WORKFORCE_PATH, GET_WORKFORCE_DESCRIPTION, overlapPath, GET_OVERLAP_DESCRIPTION, agentThreadsPath, GET_AGENT_THREADS_DESCRIPTION } from './catalogTools.js'
import { CI_SCORECARD_PATH, GET_CI_SCORECARD_DESCRIPTION, unitConfigPath, unitRunsPath, unitScopePath } from './unitsTools.js'
import type { Reg } from './toolRegistry.js'

/** The unit and catalog reads: unit scope, config and runs, ownership, domains, seats, UI blocks, workforce. Registered by index.ts on the full server. */
export function registerCatalogTools(reg: Reg): void {
  // The CI views' data, for the lines and agents that use CI (the Owner,
  // 2026-11-14: CI's users are the lines up and down the ring and CI itself; they
  // use it through these answers, the page is one more reader). Each body is
  // the contract in api/internal/server/testdata/contract/units, compared with
  // what the route computes on every test run.

  reg(
    'get_unit_scope',
    'Which modules of one commit CI has to verify again, against a base commit of the same repository (read-only; nothing is started). The answer is computed from the two commits\' own declarations (bifrost.units.yaml): a module whose tasks all keep the keys they had at the base does not run, and the base\'s passing CI run stands for it. Returns {repo, commit, base, declared, modules: [{module, tasks, changed, run, why, run_units, same_units}], note?, base_run?}. modules[].run is whether the module runs; run_units and same_units name the module\'s units (a Go package with tests is one) that have a task whose key the base does not have, and those whose tasks all keep the base\'s keys: CI acts on run alone, the units say what a run by unit would be; changed of tasks is how many of its tasks have a key the base does not have; why names what differs, most tasks first: "needs <input>" is a declared input by its reference ("needs other-repo:path" is a path of a pinned repository, "needs ." the whole repository), any other word is a part of the key ("tree" the module\'s own directory, "libs" Go library code it imports, "tests"/"test_files" its tests, "script" the entry script, "image", "new: the base has no such task"). base_run is the CI run whose pass stands for the modules that do not run. EVERYTHING RUNS, and note says why, when: declared is false (the commit has no bifrost.units.yaml: the project is one block); the declaration does not read (note carries the parser\'s reason); no base was given, or the base is the commit itself; the base has no declaration that reads; or the evidence ledger has no passing full CI of the base ("it says none" or "it says Failed"): a base that was red or never verified vouches for nothing. In those cases every listed module has run=true and why repeats the note. A commit or base Gitea does not have is an error, not "everything runs". The first answer after a platform restart can take about 30 seconds.',
    { repo: REPO, commit: SHA, base: SHA.optional().describe('The commit to compare with, usually the merge base with main; left out, everything runs') },
    async ({ repo, commit, base }) =>
      jsonResult(await platformGet(unitScopePath(repo, commit, base))),
    { level: 'read', method: 'GET', route: '/api/v1/units/scope', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_unit_config',
    'How CI is set up for one project, read from the declaration CI itself reads (read-only). Without commit it is main\'s head. Returns {repo, commit, declared, note?, pins: [{repo, commit, tree}], modules: [{name, kind?, root, image?, template?, needs, tasks: [{task, units, shards?}], units, declared_inputs, whole_repository}]}. declared false: the project has no bifrost.units.yaml, it is one block and all of it runs on every change (note says so; modules is empty). declared true with a note and no modules: the declaration does not read, so everything runs; note carries the parser\'s reason. pins are the other repositories this one is tested with, each at a commit. For a module: root is its directory; needs are the inputs of every one of its tasks beside its own directory ("other-repo:path" is a path of a pinned repository); tasks lists each task with how many units it has (a unit is a Go package with tests, or the module itself) and into how many shards the largest is cut; units is the module\'s distinct units; declared_inputs is how many units declare inputs of their own; whole_repository is how many units have the whole repository as their input: those run on every change, whatever it touches, which is why a declared project can still run whole. Not in the answer yet: contracts between modules, which module ships alone, and a module\'s duration. The first answer for a large project after a platform restart can take about 30 seconds.',
    { repo: REPO, commit: SHA.optional().describe('Left out: the head of main') },
    async ({ repo, commit }) =>
      jsonResult(await platformGet(unitConfigPath(repo, commit))),
    { level: 'read', method: 'GET', route: '/api/v1/units/config', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_unit_runs',
    'The newest CI runs of one project, newest first, read from the runs the cluster still retains (read-only). A project is the value of the bifrost.io/repo label its runs carry; a run that merges a branch is not listed. Returns {repo, as_of, runs: [{name, pipeline, revision, status, trigger?, full, created_at, seconds?, tested_by?, asked, run_modules?, scope_why?, build_node?, build_node_why?, tasks: [{task, status, seconds?, waited?}]}]}. as_of is when the cluster was read; one answer a project is kept for 30 seconds. status is Succeeded, Failed, Running or Unknown; seconds (start to completion) is absent while a run is going. full true: a daily full run, everything runs whatever changed. tested_by set: this run ran nothing itself and stands on that run\'s verdict (the run of main\'s push after a landing); ignore its run_modules, which is what its own check answered about a commit already on main. asked false: the run\'s pipeline does not report which modules ran (never read that as "all" or "none"). asked true: run_modules is "*" when every module ran, otherwise the names of the modules that ran, each between spaces (" api repo " means api and repo ran; the modules not named were left out and the base\'s passing run stands for them); scope_why is the reason as the run wrote it. EVERYTHING RAN ("*") with these reasons: "the platform says every module runs" (every module\'s keys changed, or the platform answered everything for its own reason: see get_unit_scope); "the commit has no declaration: the project is one block"; "the platform gave no scope" (it did not answer in time, e.g. while restarting); "the answer is not one this task reads"; "not asked: the changes against main were not read" (a commit already on main, a full run). build_node and build_node_why: the node the platform placed the run on and its one line on why ("no node fits; ..." when none did, "not chosen" when it left the run to the scheduler); absent on a run it never saw. tasks: seconds is creation to completion, waited is creation to its first step starting. An empty runs list means no CI run of that project is retained, not that none ever ran.',
    { repo: REPO, limit: z.number().int().min(1).max(100).optional().describe('Default 30') },
    async ({ repo, limit }) =>
      jsonResult(await platformGet(unitRunsPath(repo, limit))),
    { level: 'read', method: 'GET', route: '/api/v1/units/runs', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_unperceived',
    GET_UNPERCEIVED_DESCRIPTION,
    { repo: REPO },
    async ({ repo }) =>
      jsonResult(await platformGet(unperceivedPath(repo))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/unperceived', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_owner',
    GET_OWNER_DESCRIPTION,
    {
      repo: REPO,
      path: z.string().min(1).max(1024).describe('A path from the repository root, e.g. api/internal/catalog/scan.go'),
      domain: z.string().min(1).max(64).optional().describe('For a path no row covers: the domain to fill in the claim row'),
    },
    async ({ repo, path, domain }) =>
      jsonResult(await platformGet(ownerPath(repo, path, domain))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/owner', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_catalog_index',
    GET_CATALOG_INDEX_DESCRIPTION,
    {},
    async () =>
      jsonResult(await platformGet(CATALOG_INDEX_PATH)),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/index', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_domain_status',
    GET_DOMAIN_STATUS_DESCRIPTION,
    {
      parts: z
        .array(z.string().regex(/^[a-z_]{1,40}$/))
        .max(20)
        .optional()
        .describe('Top-level fields to answer besides the head (version, at, commit, fresh_within_seconds, stale, note), e.g. ["domains"]; leave out for every field (the whole status is about 240 KB)'),
    },
    async ({ parts }) =>
      jsonResult(await platformGet(CATALOG_STATUS_PATH + (parts && parts.length ? '?parts=' + encodeURIComponent(parts.join(',')) : ''))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/status', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_domain',
    GET_DOMAIN_DESCRIPTION,
    { id: z.string().min(1).max(64).describe('A domain id, e.g. plan (get_domain_status lists them)') },
    async ({ id }) =>
      jsonResult(await platformGet(domainPath(id))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/domain', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'find_by_task',
    FIND_BY_TASK_DESCRIPTION,
    { task: z.string().min(1).max(200).describe('A few words of what you want done, e.g. why is my commit red') },
    async ({ task }) =>
      jsonResult(await platformGet(taskPath(task))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/domain', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_package_users',
    GET_PACKAGE_USERS_DESCRIPTION,
    { package: z.string().min(1).max(256).optional().describe('A package directory, e.g. api/internal/catalog; leave out for every package') },
    async ({ package: pkg }) =>
      jsonResult(await platformGet(packageUsersPath(pkg))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/users', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_overlap',
    GET_OVERLAP_DESCRIPTION,
    {
      session: z.string().min(1).max(128).optional().describe('A session: thread:local_... or local_...'),
      domain: z.string().min(1).max(64).optional().describe('A domain id from the ownership table'),
      days: z.number().int().min(1).max(14).optional().describe('Window in days back from now; default 7'),
    },
    async ({ session, domain, days }) => jsonResult(await platformGet(overlapPath({ session, domain, days }))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/overlap', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_seats',
    GET_SEATS_DESCRIPTION,
    {},
    async () => jsonResult(await platformGet(SEATS_PATH)),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/seats', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_ui_blocks',
    GET_UI_BLOCKS_DESCRIPTION,
    {
      id: z.string().min(1).max(64).optional().describe('A block id (ci-trend) or a product id (ci), which brings its blocks'),
      product: z.string().min(1).max(32).optional().describe('ci, plan, brief or scene'),
      ask: z.string().min(1).max(200).optional().describe('Words one asks with, found in a block\'s ask, name or answers'),
    },
    async ({ id, product, ask }) => jsonResult(await platformGet(uiBlocksPath({ id, product, ask }))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/ui-blocks', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_seat_card',
    GET_SEAT_CARD_DESCRIPTION,
    {
      seat: z.string().min(1).max(64).optional().describe('A seat id, e.g. 0-2-catalog. Give seat or thread, exactly one'),
      thread: z.string().min(1).max(128).optional().describe('A thread, e.g. your own thread:local_... (whoami says it); instead of seat'),
    },
    async ({ seat, thread }) => {
      if (!seat === !thread) {
        return jsonResult({ error: 'give one of seat or thread: your own thread is in whoami' })
      }
      return jsonResult(await platformGet(seatCardPath(seat, thread)))
    },
    { level: 'read', method: 'GET', route: '/api/v1/catalog/seat', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_workforce',
    GET_WORKFORCE_DESCRIPTION,
    {},
    async () => jsonResult(await platformGet(WORKFORCE_PATH)),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/workforce', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_agent_threads',
    GET_AGENT_THREADS_DESCRIPTION,
    {
      sidebar: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).optional().describe('One desktop thread, e.g. local_...'),
      session: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).optional().describe('One session key'),
    },
    async ({ sidebar, session }) => jsonResult(await platformGet(agentThreadsPath(sidebar, session))),
    { level: 'read', method: 'GET', route: '/api/v1/agent/threads', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_ci_scorecard',
    GET_CI_SCORECARD_DESCRIPTION,
    {},
    async () => jsonResult(await platformGet(CI_SCORECARD_PATH)),
    { level: 'read', method: 'GET', route: '/api/v1/ci/scorecard', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_catalog_repositories',
    GET_CATALOG_REPOSITORIES_DESCRIPTION,
    {},
    async () => jsonResult(await platformGet(REPOSITORIES_PATH)),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/repositories', role: 'viewer', phase: 'Agent' },
  )
}
