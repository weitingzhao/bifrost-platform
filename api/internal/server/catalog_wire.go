package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	lawassembly "github.com/weitingzhao/bifrost-platform/api/internal/law/assembly"
	lineageassembly "github.com/weitingzhao/bifrost-platform/api/internal/lineage/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile/k8sstate"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// The map's pool of what it cannot perceive (catalog, 0.2 map line,
// 2026-11-20): the workers scan main of each repository the CI scorecard
// knows every catalog.Every and keep the pool; GET /catalog/unperceived reads
// what was kept, never Gitea. This file hands catalog Gitea's tree reader.

func (s *Server) catalogScanner() *catalog.Scanner {
	s.catalogOnce.Do(func() {
		s.catalog = &catalog.Scanner{Source: s.catalogSource}
		s.catalog.AfterRound = func(ctx context.Context) { s.catalog.KeepStatus(ctx, s.catalogStatusInputs()) }
		s.catalog.UsersChanged = coordassembly.BusCatalogusersWriter{DB: func() eventlog.DB { return s.bus.db() }}.Kept
		s.catalog.LandingChanged = coordassembly.BusCataloglandingWriter{DB: func() eventlog.DB { return s.bus.db() }}.Kept
		// The map's coverage records go to the evaluation domain's checkup
		// coverage, written as the controller (the in-process writer; the
		// record's rule names the map).
		s.catalog.Coverage = func(ctx context.Context, c catalog.Coverage) error {
			read := c.Read
			rep := coordassembly.CheckupReport{Item: c.Item, Rule: c.Rule, Repo: c.Repo, Commit: c.Commit, FilesSHA256: c.FilesSHA256,
				Read: &read, CheckedAt: c.CheckedAt.UTC().Format(time.RFC3339Nano), Session: "-"}
			for _, x := range c.Excluded {
				rep.Excluded = append(rep.Excluded, coordassembly.CheckupExcluded{Glob: x.Glob, Why: x.Why})
			}
			_, _, err := s.checkup.Submit(ctx, actor.Writer{Actor: "controller"}, rep)
			return err
		}
		// When a commit landed (its committer date, which the landing
		// writes): how long a new main commit waits to be on the map.
		s.catalog.CommitTime = func(ctx context.Context, repo, commit string) (time.Time, error) {
			if s.delivery == nil || repo == catalog.ClusterRepo || repo == catalog.DatabaseRepo {
				return time.Time{}, errors.New("not a Gitea repository")
			}
			s.unitTreesOf()
			body, err := s.unitTrees.Get(ctx, url.PathEscape(repo)+"/git/commits/"+url.PathEscape(commit)+"?stat=false&verification=false&files=false", 1<<20)
			if err != nil {
				return time.Time{}, err
			}
			var doc struct {
				SHA    string `json:"sha"`
				Commit struct {
					Committer struct {
						Date time.Time `json:"date"`
					} `json:"committer"`
				} `json:"commit"`
			}
			if err := json.Unmarshal(body, &doc); err != nil || doc.SHA != commit {
				return time.Time{}, fmt.Errorf("gitea: %s commit %s: not that commit (%v)", repo, commit, err)
			}
			return doc.Commit.Committer.Date, nil
		}
		// The tech-debt file's history for its entries' ages: the commits
		// that change it (git log head -- path, 50 a page, each with its files:
		// Gitea's path filter alone lists commits that do not, TD-619) and one commit's
		// diff. The map reads a bounded number a round (catalog/techdebt_age.go).
		s.catalog.DebtHistory = &catalog.DebtHistory{
			Log: func(ctx context.Context, repo, path, head, stop string) ([]catalog.DebtCommit, error) {
				if s.delivery == nil {
					return nil, errors.New("delivery is not wired")
				}
				s.unitTreesOf()
				// Paged by moving sha to the last commit read, not by page:
				// Gitea's page= over a path filter repeated commits (TD-619).
				var out []catalog.DebtCommit
				cursor := head
				for n := 0; n < 40; n++ {
					q := url.Values{"sha": {cursor}, "path": {path}, "stat": {"false"}, "verification": {"false"}, "files": {"true"},
						"limit": {"50"}, "page": {"1"}}
					body, err := s.unitTrees.Get(ctx, url.PathEscape(repo)+"/commits?"+q.Encode(), 4<<20)
					if err != nil {
						return nil, err
					}
					var listed []struct {
						SHA    string `json:"sha"`
						Commit struct {
							Committer struct {
								Date time.Time `json:"date"`
							} `json:"committer"`
						} `json:"commit"`
						Files []struct {
							Filename string `json:"filename"`
						} `json:"files"`
					}
					if err := json.Unmarshal(body, &listed); err != nil {
						return nil, fmt.Errorf("gitea: %s commits of %s: %w", repo, path, err)
					}
					fresh := 0
					for _, c := range listed {
						if n > 0 && c.SHA == cursor {
							continue
						}
						if c.SHA == stop {
							return out, nil
						}
						files := make([]string, 0, len(c.Files))
						for _, f := range c.Files {
							files = append(files, f.Filename)
						}
						out = append(out, catalog.DebtCommit{SHA: c.SHA, At: c.Commit.Committer.Date, Files: files})
						cursor, fresh = c.SHA, fresh+1
					}
					if len(listed) < 50 || fresh == 0 {
						if stop != "" {
							return nil, fmt.Errorf("gitea: %s: %s is not in the history of %s", repo, stop, path)
						}
						return out, nil
					}
				}
				return nil, fmt.Errorf("gitea: %s: the history of %s runs past 40 pages", repo, path)
			},
			Diff: func(ctx context.Context, repo, sha string) ([]byte, error) {
				if s.delivery == nil {
					return nil, errors.New("delivery is not wired")
				}
				s.unitTreesOf()
				return s.unitTrees.Get(ctx, url.PathEscape(repo)+"/git/commits/"+url.PathEscape(sha)+".diff", 16<<20)
			},
		}
	})
	return s.catalog
}

func (s *Server) catalogSource(ctx context.Context, repo string) (catalog.Tree, error) {
	if repo == catalog.ClusterRepo {
		return s.catalogClusterTree(ctx)
	}
	if repo == catalog.DatabaseRepo {
		return s.catalogDatabaseTree(ctx)
	}
	if s.delivery == nil {
		return catalog.Tree{}, errors.New("this platform does not read Gitea")
	}
	commit, err := s.mainHead(ctx, repo)
	if err != nil {
		return catalog.Tree{}, err
	}
	tree, err := s.unitTreesOf()(ctx, repo, commit)
	if err != nil {
		return catalog.Tree{}, err
	}
	var files []string
	for _, e := range tree.Walk("") {
		files = append(files, e.Path)
	}
	return catalog.Tree{Commit: commit, Files: files, Read: func(p string) ([]byte, bool, error) {
		if e, ok := tree.Lookup(p); !ok || e.Dir {
			return nil, false, nil
		}
		raw, err := tree.ReadFile(p)
		if errors.Is(err, fs.ErrNotExist) {
			return nil, false, nil
		}
		return raw, err == nil, err
	}, Blob: func(p string) string {
		if e, ok := tree.Lookup(p); ok && !e.Dir {
			return e.ID
		}
		return ""
	}}, nil
}

// catalogScanAhead starts the scanner in the workers: every repository of the
// Gitea organization the releases clone from (the tenant's own list: the
// platform names none of them), the CI scorecard's until the first listing.
func (s *Server) catalogScanAhead(ctx context.Context) {
	if s.delivery == nil {
		return
	}
	fallback := make([]string, 0, len(verificationassembly.CIScoreRepos))
	for _, r := range verificationassembly.CIScoreRepos {
		fallback = append(fallback, r.Repo)
	}
	fallback = append(fallback, catalog.DatabaseRepo, catalog.ClusterRepo)
	s.catalogScanner().Run(ctx, func(ctx context.Context) ([]string, error) {
		repos, err := s.catalogRepos(ctx)
		if err != nil {
			return nil, err
		}
		// The database and the cluster are scanned last: their rows are the
		// platform table's, kept by that repository's scan earlier in the
		// same round.
		return append(repos, catalog.DatabaseRepo, catalog.ClusterRepo), nil
	}, fallback)
}

// catalogDatabaseTree lists the platform's own database's tables (every
// schema but the system ones, from pg_tables: it lists tables whatever the
// role may read) as "<schema>/<table>/table" files, against the kept
// "tables" rows. The tenants' databases are not read (ISSUE-34).
func (s *Server) catalogDatabaseTree(ctx context.Context) (catalog.Tree, error) {
	if s.agentRuntime == nil || s.agentRuntime.late == nil || !s.agentRuntime.late.Ready() {
		return catalog.Tree{}, errors.New("the platform's database is not connected on this process")
	}
	rows, commit, ok := s.catalogScanner().TableRows()
	if !ok {
		return catalog.Tree{}, errors.New("no repository scanned yet has the ownership table's sections")
	}
	tx, err := s.agentRuntime.late.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return catalog.Tree{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rs, err := tx.Query(ctx, `SELECT schemaname, tablename FROM pg_catalog.pg_tables
		WHERE schemaname NOT IN ('pg_catalog', 'information_schema') AND schemaname NOT LIKE 'pg_toast%'`)
	if err != nil {
		return catalog.Tree{}, err
	}
	var files []string
	for rs.Next() {
		var schema, table string
		if err := rs.Scan(&schema, &table); err != nil {
			rs.Close()
			return catalog.Tree{}, err
		}
		files = append(files, schema+"/"+table+"/table")
	}
	rs.Close()
	if err := rs.Err(); err != nil {
		return catalog.Tree{}, err
	}
	sort.Strings(files)
	return catalog.WorkloadTree(commit, files, rows)
}

// catalogClusterTree lists what runs in the cluster (Deployments,
// StatefulSets, DaemonSets, CronJobs of every namespace, with the platform's
// cluster-wide read) as "<namespace>/<name>/<kind>" files, against the kept
// "workloads" rows.
func (s *Server) catalogClusterTree(ctx context.Context) (catalog.Tree, error) {
	if s.cluster == nil {
		return catalog.Tree{}, errors.New("this platform does not read a cluster")
	}
	rows, commit := s.catalogScanner().WorkloadRows()
	if rows == nil {
		return catalog.Tree{}, errors.New("no repository scanned yet has a workloads section")
	}
	kube, _, err := s.cluster.Service().KubernetesClient()
	if err != nil {
		return catalog.Tree{}, err
	}
	seen := map[string]bool{}
	health := map[string]catalog.Health{}
	add := func(ns, name, kind string) { seen[ns+"/"+name+"/"+kind] = true }
	judge := func(ns, name string, desired, ready int) {
		health[ns+"/"+name] = catalog.Health{Desired: desired, Ready: ready, Judged: true}
	}
	opts := metav1.ListOptions{}
	deps, err := kube.AppsV1().Deployments("").List(ctx, opts)
	if err != nil {
		return catalog.Tree{}, err
	}
	for _, o := range deps.Items {
		add(o.Namespace, o.Name, "deployment")
		judge(o.Namespace, o.Name, replicasOf(o.Spec.Replicas), int(o.Status.ReadyReplicas))
		for _, c := range o.Status.Conditions {
			if c.Type == appsv1.DeploymentProgressing {
				h := health[o.Namespace+"/"+o.Name]
				h.Rolling = o.Status.ObservedGeneration < o.Generation || (c.Status == corev1.ConditionTrue && c.Reason != "NewReplicaSetAvailable")
				health[o.Namespace+"/"+o.Name] = h
			}
		}
	}
	sts, err := kube.AppsV1().StatefulSets("").List(ctx, opts)
	if err != nil {
		return catalog.Tree{}, err
	}
	for _, o := range sts.Items {
		add(o.Namespace, o.Name, "statefulset")
		judge(o.Namespace, o.Name, replicasOf(o.Spec.Replicas), int(o.Status.ReadyReplicas))
	}
	dss, err := kube.AppsV1().DaemonSets("").List(ctx, opts)
	if err != nil {
		return catalog.Tree{}, err
	}
	// A node that is woken on demand and switched off now leaves its
	// DaemonSets a replica short on purpose (m_01M9E31PV1).
	var off []string
	if nodes, err := kube.CoreV1().Nodes().List(ctx, metav1.ListOptions{LabelSelector: "bifrost.io/wol=enabled"}); err == nil {
		for _, n := range nodes.Items {
			for _, c := range n.Status.Conditions {
				if c.Type == corev1.NodeReady && c.Status != corev1.ConditionTrue {
					off = append(off, n.Name)
				}
			}
		}
	}
	for _, o := range dss.Items {
		add(o.Namespace, o.Name, "daemonset")
		h := catalog.Health{Desired: int(o.Status.DesiredNumberScheduled), Ready: int(o.Status.NumberReady), Judged: true}
		for _, node := range off {
			if h.Ready >= h.Desired {
				break
			}
			pods, err := kube.CoreV1().Pods(o.Namespace).List(ctx, metav1.ListOptions{
				LabelSelector: metav1.FormatLabelSelector(o.Spec.Selector), FieldSelector: "spec.nodeName=" + node})
			if err == nil && len(pods.Items) > 0 {
				h.Desired--
				h.Away++
			}
		}
		health[o.Namespace+"/"+o.Name] = h
	}
	cjs, err := kube.BatchV1().CronJobs("").List(ctx, opts)
	if err != nil {
		return catalog.Tree{}, err
	}
	for _, o := range cjs.Items {
		add(o.Namespace, o.Name, "cronjob")
		if _, ok := health[o.Namespace+"/"+o.Name]; !ok {
			health[o.Namespace+"/"+o.Name] = catalog.Health{}
		}
	}
	// The database: CNPG makes its pods directly, so none of the lists above
	// has it. Read with the platform's get/list on postgresql.cnpg.io; a
	// cluster without the operator (no such API) simply has none.
	if rc := kube.Discovery().RESTClient(); rc != nil {
		raw, err := rc.Get().AbsPath("/apis/postgresql.cnpg.io/v1/clusters").DoRaw(ctx)
		if err == nil {
			dbs, perr := catalog.ParseDatabaseClusters(raw)
			err = perr
			for _, d := range dbs {
				add(d.Namespace, d.Name, "postgres")
				judge(d.Namespace, d.Name, d.Instances, d.Ready)
			}
		}
		if err != nil {
			slog.Warn("catalog: list database clusters", "err", err)
		}
	}
	s.catalogHealth.Store(health)
	keys := make([]string, 0, len(seen))
	for k := range seen {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return catalog.WorkloadTree(commit, keys, rows)
}

// catalogRepos lists the organization's repositories that are neither
// archived nor empty, with the delivery service's read-only credential.
func (s *Server) catalogRepos(ctx context.Context) ([]string, error) {
	acc, err := gitAccess(s.delivery.GiteaAccess)(ctx)
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 20 * time.Second}
	var out []string
	for page := 1; page <= 10; page++ {
		u := strings.TrimRight(acc.Base, "/") + "/api/v1/orgs/" + url.PathEscape(acc.Org) + "/repos?limit=50&page=" + strconv.Itoa(page)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return nil, err
		}
		if acc.User != "" {
			req.SetBasicAuth(acc.User, acc.Pass)
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		var raw []struct {
			Name     string `json:"name"`
			Archived bool   `json:"archived"`
			Empty    bool   `json:"empty"`
		}
		err = json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&raw)
		_ = resp.Body.Close()
		if resp.StatusCode/100 != 2 {
			return nil, fmt.Errorf("gitea repos: status %d", resp.StatusCode)
		}
		if err != nil {
			return nil, err
		}
		for _, r := range raw {
			if !r.Archived && !r.Empty {
				out = append(out, r.Name)
			}
		}
		if len(raw) < 50 {
			break
		}
	}
	sort.Strings(out)
	return out, nil
}

// mountCatalog: the pool is read-only and names repositories and paths, so
// viewer and above.
func (s *Server) mountCatalog(r chi.Router) {
	viewer := r.With(s.auth.Require(actuation.RoleViewer))
	viewer.Method(http.MethodGet, "/catalog/unperceived", catalog.Route{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/owner", catalog.OwnerRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/index", catalog.IndexRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/status", catalog.StatusRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/capabilities", catalog.CapabilitiesRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/users", catalog.UsersRoute{Scanner: s.catalogScanner()})
	seatsPast := func(doc catalog.SeatsDoc) func(string) []string {
		// The same successions mail follows (coord.SuccessionReader).
		now, sitting := doc.SittingNow()
		return s.seatSucc.Successors(coordassembly.CoordRosterRef{Repo: doc.Repo, Commit: doc.Commit, Path: doc.Path, Now: now, Sitting: sitting}).Predecessors
	}
	viewer.Method(http.MethodGet, "/catalog/seats", catalog.SeatsRoute{Scanner: s.catalogScanner(), Past: seatsPast})
	viewer.Method(http.MethodGet, "/catalog/services-manifest", catalog.ServicesManifestRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/ui-blocks", catalog.UIBlocksRoute{Scanner: s.catalogScanner()})
	// One index to search the map by: domains, tasks, contract entries,
	// seats, pages and blocks (ISSUE-114).
	viewer.Method(http.MethodGet, "/catalog/search", catalog.SearchRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/seat", catalog.SeatRoute{Scanner: s.catalogScanner()})
	// The workforce read is lent each thread's signs from the
	// platform's own records: its mailbox (last letter read, unread, the oldest
	// unread), the lineage's commits of the last 14 days by session and the
	// thread list's last heartbeat by session; and each seat's newest open
	// ledger item.
	// commitsWithin is each session's last commit of the last 14 days, and
	// whether the commits were read within wait. A cold lineage build reads
	// every repository (about 14 s); past the wait the build goes on and fills
	// the lineage's cache for the next read, and this one reads commits as not
	// read.
	commitsWithin := func(ctx context.Context, wait time.Duration) (map[string]time.Time, bool) {
		last := map[string]time.Time{}
		if s.lineage == nil {
			return last, false
		}
		got := make(chan []lineageassembly.Commit, 1)
		go func() {
			defer safego.Recover("catalog.workforce.commits")
			got <- s.lineage.Commits(14)
		}()
		select {
		case cs := <-got:
			for _, c := range cs {
				if c.Session != "" && c.At.After(last[c.Session]) {
					last[c.Session] = c.At
				}
			}
			return last, true
		case <-time.After(wait):
			return last, false
		case <-ctx.Done():
			return last, false
		}
	}
	workforce := catalog.WorkforceInputs{Signs: func(ctx context.Context, threads []string) (map[string]catalog.ThreadSigns, error) {
		out := map[string]catalog.ThreadSigns{}
		lastCommit, commitsRead := commitsWithin(ctx, 3*time.Second)
		var rt *agentRuntime
		if s.agentRuntime != nil && s.agentRuntime.api != nil && s.agentRuntime.api.DB != nil {
			rt = s.agentRuntime
		}
		var beats map[string]time.Time
		beatsRead := false
		if s.agentThreads != nil {
			if b, err := s.agentThreads.LastBeats(ctx); err == nil {
				beats, beatsRead = b, true
			}
		}
		now := time.Now()
		for _, th := range threads {
			sg := catalog.ThreadSigns{BeatsRead: beatsRead, CommitsRead: commitsRead}
			if at, ok := beats[strings.TrimPrefix(th, "thread:")]; ok {
				sg.LastBeat = &at
			}
			if at, ok := lastCommit[strings.TrimPrefix(th, "thread:")]; ok {
				sg.LastCommit = &at
			}
			if rt != nil {
				if mail, err := coordassembly.CoordReadRecipientMail(ctx, rt.api.DB, th, "", now); err == nil {
					n := mail.Unread
					sg.Unread, sg.OldestUnread, sg.LastRead, sg.MailRead = &n, mail.OldestUnreadAt, mail.LastReadAt, true
				} else {
					return out, err
				}
			}
			out[th] = sg
		}
		return out, nil
	}, Doing: func(ctx context.Context, lines []string) (map[string]*catalog.Doing, error) {
		if s.agentRuntime == nil || s.agentRuntime.api == nil {
			return nil, nil
		}
		a := s.agentRuntime.api
		ds, err := ownerassembly.LedgerRoutes{Host: host{a}, Evidence: a.LedgerEvidence}.Doings(ctx, lines)
		if err != nil {
			return nil, err
		}
		out := make(map[string]*catalog.Doing, len(ds))
		for line, d := range ds {
			if d != nil {
				out[line] = &catalog.Doing{ID: d.ID, Title: d.Title, UpdatedAt: d.UpdatedAt}
			}
		}
		return out, nil
	}}
	// Section two, the uses between domains, is the metrics line's
	// domain_edge_* readings over the last ended days; a letter's end is
	// mapped to the domain of the seat its thread sits.
	workforce.Edges = coordassembly.EvalWorkforceEdges(s.recordDB, coordassembly.EvalLookups{DomainOf: func(session string) string {
		for _, st := range s.catalogScanner().Seats().Seats {
			if st.Domain != "" && strings.TrimPrefix(st.Thread, "thread:") == session {
				return st.Domain
			}
		}
		return ""
	}})
	// The side sessions are the thread list's desktop threads whose beats
	// named the thread that started them, heard within the read's window.
	workforce.Sides = func(ctx context.Context) ([]catalog.SideSession, error) {
		if s.agentThreads == nil {
			return nil, errors.New("the thread list is not wired")
		}
		sp, err := s.agentThreads.Spawned(ctx, time.Now().Add(-catalog.SidesWithin))
		if err != nil {
			return nil, err
		}
		out := make([]catalog.SideSession, 0, len(sp))
		for _, x := range sp {
			out = append(out, catalog.SideSession{Thread: x.Sidebar, OpenedBy: x.SpawnedFrom, Title: x.Title})
		}
		return out, nil
	}
	// The threads' titles are the thread list's, as the heartbeats reported
	// them.
	workforce.Titles = func(ctx context.Context) (map[string]string, error) {
		if s.agentThreads == nil {
			return nil, errors.New("the thread list is not wired")
		}
		return s.agentThreads.Titles(ctx)
	}
	workforce.Sessions = func(ctx context.Context) (map[string][]catalog.SessionRef, error) {
		read := s.catalogStatusInputs().Sessions
		if read == nil {
			return nil, errors.New("the thread list is not wired")
		}
		return read(ctx)
	}
	// The committers are the sessions in the lineage's commits of the last
	// 14 days, the same read the signs take their last commit from; a
	// committer no member names is listed as unlisted.
	workforce.Committers = func(ctx context.Context) (map[string]time.Time, error) {
		last, read := commitsWithin(ctx, 3*time.Second)
		if !read {
			return nil, errors.New("the lineage's commits were not read in time")
		}
		return last, nil
	}
	workforce.Past = seatsPast
	workforceRoute := catalog.NewWorkforceRoute(s.catalogScanner(), workforce)
	workforceRoute.Warm(catalog.WorkforceWarmAfter)
	viewer.Method(http.MethodGet, "/catalog/workforce", workforceRoute)
	viewer.Method(http.MethodGet, "/catalog/repo-users", catalog.RepoUsersRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/universe", catalog.UniverseRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/repositories", catalog.RepositoriesRoute{Scanner: s.catalogScanner()})
	viewer.Method(http.MethodGet, "/catalog/domain", catalog.DomainRoute{Scanner: s.catalogScanner()})
	// The overlap read is lent the agent commits (lineage), a commit's changed
	// paths (delivery's Gitea read, the one line_out_of_domain reads) and a
	// session's seat by the roster, a thread that sat a seat before reading
	// as that seat's (the successions mail follows).
	overlapIn := catalog.OverlapInputs{SeatOf: func(session string) (catalog.Seat, bool) {
		doc := s.catalogScanner().Seats()
		for _, st := range doc.Seats {
			if st.Domain != "" && st.Via != "liaison" && strings.TrimPrefix(st.Thread, "thread:") == session {
				return st, true
			}
		}
		pred := seatsPast(doc)
		for _, st := range doc.Seats {
			if st.Domain == "" || st.Thread == "" || st.Via == "liaison" {
				continue
			}
			for _, p := range pred(st.Thread) {
				if strings.TrimPrefix(p, "thread:") == session {
					return st, true
				}
			}
		}
		return catalog.Seat{}, false
	}}
	s.seatOf = overlapIn.SeatOf // the waits reading names seats by the same rule
	if s.lineage != nil {
		overlapIn.Commits = func(days int) []catalog.OverlapCommit {
			cs := s.lineage.Commits(days)
			out := make([]catalog.OverlapCommit, 0, len(cs))
			for _, c := range cs {
				out = append(out, catalog.OverlapCommit{Repo: c.Repo, SHA: c.SHA, Session: c.Session, Ref: c.Ref, At: c.At})
			}
			return out
		}
	}
	if s.delivery != nil {
		overlapIn.Files = s.delivery.PolicyFacts().CommitFiles
	}
	overlapRoute := catalog.NewOverlapRoute(s.catalogScanner(), overlapIn)
	overlapRoute.Warm(catalog.WorkforceWarmAfter)
	viewer.Method(http.MethodGet, "/catalog/overlap", overlapRoute)
}

func replicasOf(n *int32) int {
	if n == nil {
		return 1 // the API's default
	}
	return int(*n)
}

// catalogStatusInputs lends the map's status the cluster scan's replicas,
// the request counts Prometheus keeps of this platform's routes, and the
// domain graph the CI page keeps.
func (s *Server) catalogStatusInputs() catalog.StatusInputs {
	ns := k8sstate.Namespace()
	in := catalog.StatusInputs{
		Windows: []time.Duration{time.Hour, 24 * time.Hour, catalog.CapabilitiesWindow},
		Hosts:   []string{ns + "/platform-api", ns + "/platform-workers"},
	}
	if s.prober != nil && s.cfg != nil && len(s.cfg.Environments) > 0 {
		in.TradeRoutes = func(ctx context.Context) ([]catalog.TradeRouteProbe, bool) {
			var out []catalog.TradeRouteProbe
			for _, env := range s.cfg.Environments {
				for _, r := range s.prober.ProbeTradeRoutes(ctx, env) {
					out = append(out, catalog.TradeRouteProbe{ID: r.ID, Env: r.Env, OK: r.OK, Detail: r.Detail})
				}
			}
			return out, len(out) > 0
		}
	}
	in.Health = func() map[string]catalog.Health {
		h, _ := s.catalogHealth.Load().(map[string]catalog.Health)
		return h
	}
	if prom := s.evalProm(); prom != nil {
		in.Requests = func(ctx context.Context, routes []string, window time.Duration) (map[string]catalog.RouteCount, error) {
			want := map[string]bool{}
			for _, r := range routes {
				want[r] = true
			}
			out := map[string]catalog.RouteCount{}
			// The last values add, the window's start values subtract.
			for i, expr := range catalog.RouteCallsExprs(ns, int(window.Hours())) {
				samples, err := prom(ctx, expr)
				if err != nil {
					return nil, err
				}
				sign := 1.0
				if i == 1 {
					sign = -1
				}
				for _, sm := range samples {
					h := sm.Labels["handler"]
					if !want[h] {
						continue
					}
					c := out[h]
					c.Total += sign * sm.Value
					if sm.Labels["status"] == "5xx" {
						c.Errors += sign * sm.Value
					}
					out[h] = c
				}
			}
			return out, nil
		}
	}
	if s.delivery != nil {
		in.Boundary = func(ctx context.Context, repo string) ([]catalog.Edge, bool, error) {
			g, err := s.ciDomainsKept.Graph(ctx, s.ciDomainsSourceOf(), repo)
			if err != nil {
				return nil, false, err
			}
			edges := make([]catalog.Edge, 0, len(g.Edges))
			for _, e := range g.Edges {
				pairs := make([][2]string, 0, len(e.Pairs))
				for _, p := range e.Pairs {
					pairs = append(pairs, [2]string{p.From, p.To})
				}
				edges = append(edges, catalog.Edge{From: e.From, To: e.To, Imports: e.Imports, WrongWay: e.WrongWay,
					ToBase: g.Base != "" && e.To == g.Base, Pairs: pairs})
			}
			return edges, g.Measured, nil
		}
		in.Uses = s.catalogUses
	}
	if s.agentThreads != nil {
		in.HarnessSkills = func(context.Context) ([]string, bool) { return s.agentThreads.ReportedSkills("claude") }
		in.Sessions = func(ctx context.Context) (map[string][]catalog.SessionRef, error) {
			got, err := s.agentThreads.Sessions(ctx)
			if err != nil {
				return nil, err
			}
			out := make(map[string][]catalog.SessionRef, len(got))
			for k, ss := range got {
				for _, x := range ss {
					out[k] = append(out[k], catalog.NewSessionRef(x.Vendor, x.Thread, x.Host, x.HarnessVersion, x.SpawnedFrom, x.LastBeat))
				}
			}
			return out, nil
		}
	}
	if s.agentRuntime != nil {
		in.EventTypes = func(ctx context.Context) (map[string]int, bool) {
			if s.agentRuntime.late == nil || !s.agentRuntime.late.Ready() {
				return nil, false
			}
			tx, err := s.agentRuntime.late.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
			if err != nil {
				return nil, false
			}
			defer func() { _ = tx.Rollback(ctx) }()
			counts, err := eventlog.TypeCounts(ctx, tx, time.Now().Add(-7*24*time.Hour))
			return counts, err == nil
		}
		// The laws in force, for the walls' declarations (stale when theirs is not).
		in.LawCodes = func(ctx context.Context) (map[string]bool, bool) {
			// The register is PROD's alone (LAW-1 one): another environment's
			// copy is not a source of law, so it is not read.
			if strings.TrimSpace(os.Getenv("AGENTRT_ENV")) != "prod" {
				return nil, false
			}
			if s.agentRuntime.late == nil || !s.agentRuntime.late.Ready() {
				return nil, false
			}
			laws, err := lawassembly.LawsView(ctx, s.agentRuntime.late)
			if err != nil {
				return nil, false
			}
			codes := map[string]bool{}
			for _, l := range laws {
				if l.Code != "" && l.State == "现行" {
					codes[l.Code] = true
				}
			}
			return codes, true
		}
		// The clauses of the laws in force, for where each lands (s-land).
		in.LawClauses = func(ctx context.Context) ([]catalog.LawClause, bool) {
			if strings.TrimSpace(os.Getenv("AGENTRT_ENV")) != "prod" {
				return nil, false
			}
			if s.agentRuntime.late == nil || !s.agentRuntime.late.Ready() {
				return nil, false
			}
			laws, err := lawassembly.LawsView(ctx, s.agentRuntime.late)
			if err != nil {
				return nil, false
			}
			out := []catalog.LawClause{}
			for _, l := range laws {
				if l.Code == "" || l.State != "现行" {
					continue
				}
				for _, c := range l.Clauses {
					out = append(out, catalog.LawClause{ID: c.ID, Law: l.Code, Aliases: c.Aliases, Head: c.Head, Exempt: c.Exempt})
				}
			}
			return out, true
		}
	}
	if s.telemetry != nil {
		in.RuleGroups = func(ctx context.Context) ([]catalog.RuleGroup, bool) {
			groups, ok := s.telemetry.RuleGroups(ctx)
			out := make([]catalog.RuleGroup, 0, len(groups))
			for _, g := range groups {
				out = append(out, catalog.RuleGroup{Name: g.Name, File: g.File, Rules: g.Rules})
			}
			return out, ok
		}
	}
	in.Actions = func() []string {
		ids := []string{}
		for _, a := range ownerassembly.ActionsCatalog() {
			ids = append(ids, a.ID)
		}
		return ids
	}
	if s.cluster != nil {
		in.Namespaces = func(ctx context.Context) ([]string, bool) {
			kube, _, err := s.cluster.Service().KubernetesClient()
			if err != nil {
				return nil, false
			}
			list, err := kube.CoreV1().Namespaces().List(ctx, metav1.ListOptions{})
			if err != nil {
				return nil, false
			}
			out := make([]string, 0, len(list.Items))
			for _, n := range list.Items {
				out = append(out, n.Name)
			}
			return out, true
		}
		in.Pipelines = func(ctx context.Context, namespace string) ([]string, bool) {
			kube, _, err := s.cluster.Service().KubernetesClient()
			if err != nil || namespace == "" {
				return nil, false
			}
			raw, err := kube.Discovery().RESTClient().Get().AbsPath("/apis/tekton.dev/v1/namespaces/" + namespace + "/pipelines").DoRaw(ctx)
			if err != nil {
				return nil, false
			}
			var list struct {
				Items []struct {
					Metadata struct {
						Name string `json:"name"`
					} `json:"metadata"`
				} `json:"items"`
			}
			if json.Unmarshal(raw, &list) != nil {
				return nil, false
			}
			out := make([]string, 0, len(list.Items))
			for _, p := range list.Items {
				out = append(out, p.Metadata.Name)
			}
			return out, true
		}
		in.ClusterNodes = func(ctx context.Context) (map[string]string, bool) {
			live := s.liveHosts(ctx)
			return live.ClusterNodes, live.ClusterKnown
		}
	}
	return in
}
