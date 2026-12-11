package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/auditstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
	"github.com/weitingzhao/bifrost-platform/api/internal/checklist"
	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
	computeassembly "github.com/weitingzhao/bifrost-platform/api/internal/compute/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	lawassembly "github.com/weitingzhao/bifrost-platform/api/internal/law/assembly"
	lineageassembly "github.com/weitingzhao/bifrost-platform/api/internal/lineage/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/network"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile/k8sstate"
	"github.com/weitingzhao/bifrost-platform/api/internal/telemetry"
	tenantassembly "github.com/weitingzhao/bifrost-platform/api/internal/tenant/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
)

type Server struct {
	// checkup is POST /readings/checkup-coverage (evalreadings/checkup),
	// set in New.
	checkup coordassembly.CheckupAPI
	// fullCIRun starts the full CI of a revision with the daily full CI's runner
	// (verification/assembly wireFullCI, PROD only); nil elsewhere.
	fullCIRun func(ctx context.Context, revision string) (string, error)
	// evalLatest is one evaluation reading over the last ended day, set where
	// /readings/evaluation is mounted; a ledger standard's reading reads it.
	evalLatest func(ctx context.Context, name string, labels map[string]string) (float64, bool, error)
	// evalBefore is the same reading over the day before that one: a ledger
	// scorecard row's previous value (5-approvals/I41).
	evalBefore func(ctx context.Context, name string, labels map[string]string) (float64, bool, error)
	cfg        *config.Config
	prober     *probe.Prober
	cluster    *cluster.Handler
	// dataclone is the tenant's data clone, freshness and data probe
	// (moved out of cluster on 2026-11-17).
	dataclone *tenantassembly.DataCloneHandler
	deliveryA *deliveryassembly.Built
	mcp       *computeassembly.MCPHandler
	delivery  *deliveryassembly.DeliveryHandler
	// evalMessages is the process's one reader of commit messages for the
	// evaluation readings (evalreadings.PagedMessages), built by whichever of
	// the readout's mount and the bus's notice comes first: each built its
	// own, and a workers process read main's history twice, 160 pages a
	// repository, and each commit not on main twice (2026-12-05, TD-619).
	evalMessages struct {
		once sync.Once
		read coordassembly.EvalCommitMessage
	}
	// unitTrees reads commits' trees from Gitea for the unit plan
	// (gitread.Trees), keeping the blobs it read.
	unitTrees *gitread.Trees
	// unitRunsKept keeps the run view's answers a short while (verificationassembly.CIRunViewCache).
	unitRunsKept verificationassembly.RunsKept
	// ciScorecardKept keeps the CI scorecard a short while (ci_read_wire.go).
	ciScorecardKept verificationassembly.CIScoreCache
	// ciDomainsKept keeps the CI page's domain graph and the files commits
	// changed (ci_read_wire.go).
	ciDomainsKept verificationassembly.CIDomainsCache
	// ciPinAges keeps what the CI page's pin ages read (units_config.go, TD-620).
	ciPinAges     verificationassembly.CIConfigPinAges
	unitTreesOnce sync.Once
	// catalog is the map's pool scanner (catalog_wire.go).
	catalog     *catalog.Scanner
	catalogOnce sync.Once
	// seatSucc reads the seats' successions from the roster's history
	// (coord.SuccessionReader).
	seatSucc coordassembly.CoordSuccessionReader
	// seatOf is the seat a session sits, set where the map is mounted
	// (catalog_wire.go).
	seatOf func(session string) (catalog.Seat, bool)
	// catalogHealth is the cluster scan's last replicas (map[string]catalog.Health).
	catalogHealth atomic.Value
	// instruments answers /governance/instruments (governance_instruments.go).
	instruments     *ownerassembly.InstrumentsService
	instrumentsOnce sync.Once
	checklist       *checklist.Handler
	opsagent        *coordassembly.OpsAgentHandler
	agentgovernance *ownerassembly.GovernanceHandler
	lineage         *lineageassembly.Handler
	releases        *deliveryassembly.ReleasesHandler
	work            *ownerassembly.WorkActionsHandler
	// The out-of-band operator plane (L-1). It is one deployable: cmd/operator-plane
	// serves exactly these routes beside the operator plane, where a bad
	// platform-api release cannot reach it. plane is nil when OPERATOR_PLANE_URL
	// points at such a process — then mountPlane forwards instead of serving, and
	// nothing here constructs a second patrol autopilot.
	plane      *computeassembly.OperatorPlane
	planeURL   string
	mountPlane func(chi.Router)
	selfhealth *computeassembly.SelfHealthHandler
	network    *network.Handler
	ibgateway  *tenantassembly.IBGatewayHandler
	marketdata *tenantassembly.MarketDataHandler
	// tenant is the tenant domain's assembly (tenant/assembly): its handlers and routes.
	tenant      *tenantassembly.Tenant
	telemetry   *telemetry.Handler
	nodeLatency computeassembly.PlacementPromNodeMetrics
	devSession  *computeassembly.DevSessionHandler
	auth        *actuation.AuthService
	approvals   *ownerassembly.ApprovalsService
	// approvalsCancel stops this process's sole approval result loop.
	approvalsCancel context.CancelFunc
	// questionRuntime is the Owner-question record; the type lives in
	// agentrt/questionbridge.
	questionRuntime *ownerassembly.QuestionRuntime
	releasePolicy   *deliveryassembly.PolicyEngine
	agentThreads    *lineageassembly.Threads
	agentRuntime    *agentRuntime
	bus             busWiring // the event bus, step 1 (bus_wire.go)
	// landingHealth is what the workers wired for landing (S3): each reach
	// of the landing cards into the question store and why live is off.
	landingHealth atomic.Value // map[string]any
	authLoaded    bool
	audit         *actuation.AuditLog
	httpMetrics   *httpMetrics
	// refusals gathers the requests gates turn away (bus/wallrefusal).
	refusals *wallrefusal.Counter
	// pluginProbes, when set, replaces the four plugin health calls on /metrics.
	// Tests inject counters. Production leaves it nil.
	pluginProbes []func(context.Context) probe.PluginHealth
}

func New(cfg *config.Config) (*Server, error) {
	auth, err := actuation.LoadAuth(cfg.PlatformAuthPath)
	if errors.Is(err, actuation.ErrDuplicateSeat) {
		return nil, fmt.Errorf("platform startup: %w", err)
	}
	authLoaded := err == nil
	if err != nil {
		// Fails closed (every gated route answers 401), which reads like a bad
		// token unless the cause is said here and in /health.
		slog.Error("platform auth not loaded; every gated route will answer 401",
			"path", cfg.PlatformAuthPath, "err", err)
		auth = &actuation.AuthService{}
	}
	// Platform state (TD-196). In the cluster every state file under
	// PLATFORM_DATA_DIR lives in a ConfigMap of this pod's namespace, so a
	// rollout keeps it and the api and workers pods share it; until 2026-10-07
	// it sat on a per-pod emptyDir. Local runs keep plain files.
	auditPath := ""
	if dataDir := strings.TrimSpace(os.Getenv("PLATFORM_DATA_DIR")); dataDir != "" && k8sstate.Wanted() {
		if ns := k8sstate.Namespace(); ns != "" {
			statefile.Use(k8sstate.New(ns, k8sstate.ClientsFromEnv()).WithWatchedReads(), dataDir)
			auditPath = filepath.Join(dataDir, "audit", "audit-"+config.CurrentRole().String()+".json")
			slog.Info("platform state in ConfigMaps", "namespace", ns, "data_dir", dataDir, "audit", auditPath)
		} else {
			slog.Warn("platform state: no namespace found, keeping files (lost on rollout)")
		}
	}
	audit := actuation.NewAuditLog(auditPath)
	if active, dataDir := statefile.Active(); active && config.CurrentRole() == config.RoleAPI {
		// GET /audit is served here; the workers pod records the loops' actions
		audit.AlsoList(filepath.Join(dataDir, "audit", "audit-workers.json"))
	}
	role := config.CurrentRole()
	clusterH := cluster.NewHandler(cfg, audit)
	deliveryA := deliveryassembly.Build(cfg, audit, clusterH.Service())
	bindClusterReadings(clusterH)
	// The tenant's handlers (tenant/assembly); its data clone runs its
	// commands through cluster's PostgreSQL adapter.
	tenantA := tenantassembly.New(cfg, clusterH.Service().Entry(), audit, clusterH.Service())
	dataH, marketdataH, ibgatewayH := tenantA.DataClone, tenantA.MarketData, tenantA.IBGateway
	bindDataClone(clusterH, dataH, marketdataH)
	if role.RunsWorkers() {
		ibgatewayH.StartBackground(context.Background(), audit)
	}
	slog.Info("platform-api role",
		"role", role.String(),
		"runs_background_loops", role.RunsWorkers(),
		"note", "workers must stay a singleton — the loops keep per-process last-run state")
	if role.RunsWorkers() {
		dataH.Service().StartDataCloneScheduler(context.Background())
		computeassembly.ClusterOpsStartUpkeep(context.Background(), clusterH.Service())
	}
	prober := probe.NewProber()
	checklistH := checklist.NewHandler(cfg.ConfigDir(), audit)
	plane, planeURL, mountPlane, err := newOperatorPlane(cfg, auth, audit, role)
	if err != nil {
		return nil, err
	}
	srv := &Server{
		cfg:             cfg,
		prober:          prober,
		cluster:         clusterH,
		dataclone:       dataH,
		deliveryA:       deliveryA,
		mcp:             computeassembly.MCPNewHandler(),
		delivery:        deliveryassembly.DeliveryNewHandler(cfg, audit),
		checklist:       checklistH,
		opsagent:        coordassembly.OpsAgentNewHandler(audit),
		plane:           plane,
		planeURL:        planeURL,
		mountPlane:      mountPlane,
		agentgovernance: ownerassembly.NewGovernanceHandler(),
		selfhealth:      computeassembly.SelfHealthNewHandler(cfg, selfHealthArgoApps(deliveryA)),
		network:         network.NewHandler(audit),
		ibgateway:       ibgatewayH,
		tenant:          tenantA,
		marketdata:      marketdataH,
		telemetry:       telemetry.NewHandler(cfg, audit),
		devSession:      computeassembly.DevSessionNewHandler(computeassembly.DevSessionNewService(cfg, clusterH.Service())),
		auth:            auth,
		authLoaded:      authLoaded,
		audit:           audit,
		httpMetrics:     newHTTPMetrics(),
		refusals:        wallrefusal.NewCounter(),
	}
	srv.mcp.Sessions = srv.httpMetrics.MCPSessions
	// An audit check's coverage records: the platform lists repo@commit from
	// Gitea and reads the catalog universe kept by the map at ingest.
	srv.checkup = coordassembly.CheckupAPI{DB: srv.bus.db, Who: writerOf,
		Tree: coordassembly.CheckupTreeOf(func() (coordassembly.CheckupListing, error) {
			if srv.delivery == nil {
				return nil, errors.New("this platform does not read Gitea")
			}
			srv.unitTreesOf()
			return srv.unitTrees.Listing, nil
		}),
		Universe: func(context.Context) ([]coordassembly.CheckupUniverseRepo, error) {
			u := srv.catalogScanner().Universe()
			if len(u.Repos) == 0 {
				return nil, errors.New("the catalog universe holds no repository yet")
			}
			out := make([]coordassembly.CheckupUniverseRepo, 0, len(u.Repos))
			for _, r := range u.Repos {
				out = append(out, coordassembly.CheckupUniverseRepo{Repo: r.Repo, Commit: r.Commit})
			}
			return out, nil
		}}
	// The compute domain's readings, served on /telemetry/overview?group=compute.
	srv.telemetry.SetGroup(computeassembly.ReadingsGroup, computeassembly.ReadingsQueries)
	if role == config.RoleAPI {
		srv.telemetry.Warm(computeassembly.ReadingsGroup)
	}
	srv.checklist.BindHusbandry(tenantassembly.ChecklistSource(tenantA.Husbandry.Service()))
	// One producer of maintenance signals: only the PROD workers overlay sets
	// CHECKLIST_PROBER=on (TD-253).
	if role.RunsWorkers() && checklist.ProberWanted() {
		srv.checklist.StartProber(context.Background(), checklist.NewProberFromEnv(), checklist.ProberInterval())
	}
	releasesSvc := deliveryassembly.ReleasesNewService(cfg.ConfigDir(), func() (kubernetes.Interface, dynamic.Interface, error) {
		core, _, err := clusterH.Service().KubernetesClient()
		if err != nil {
			return nil, nil, err
		}
		rc, _, err := clusterH.Service().RestConfig()
		if err != nil {
			return nil, nil, err
		}
		dyn, err := dynamic.NewForConfig(rc)
		return core, dyn, err
	})
	if role.RunsWorkers() && deliveryassembly.ReleasesRecorderWanted() {
		releasesSvc.Start(kubemetrics.WithSite(context.Background(), "releases.tick"), 5*time.Minute)
	}
	srv.releases = deliveryassembly.ReleasesNewHandler(releasesSvc)
	// A unit plan's pin with advance stg follows what STG ships (TD-588).
	verificationassembly.FollowRelease(releasesSvc.Follow("platform", "stg"))
	if srv.delivery != nil {
		verificationassembly.KnowAncestry(srv.delivery.IsAncestor)
		releasesSvc.SetRunReader(srv.delivery.GateRuns)
		srv.delivery.SetNodeMetricsReader(deliveryNodeMetrics(srv.buildNodeMetrics))
		srv.delivery.SetProdPrepare(srv.migrateBeforeProd)
		// restart_k3s_service waits on running land/deliver runs (question:296).
		computeassembly.NodesBindLandDeliverRuns(srv.delivery.LandOrDeliverRunsInFlight)
	}
	titleStore := lineageassembly.NewTitleStore(releasesSvc.Status().Namespace, func() (kubernetes.Interface, error) {
		core, _, err := clusterH.Service().KubernetesClient()
		return core, err
	})
	srv.agentgovernance.UseTrustOverrideStore(ownerassembly.GovernanceTrustOverrideStoreWithFallback(
		filepath.Join(cfg.ConfigDir(), "trust-overrides.yaml"),
		config.BundledFile("trust-overrides.yaml"),
	))
	slog.Info("trust overrides store", "location", srv.agentgovernance.TrustOverrideLocation())
	srv.wireLineage(releasesSvc, titleStore)
	srv.wireWorkActions(cfg, clusterH)
	dataDir := strings.TrimSpace(os.Getenv("PLATFORM_DATA_DIR"))
	if dataDir == "" {
		dataDir = filepath.Join(cfg.ConfigDir(), "..", "data")
	}
	srv.approvals = ownerassembly.ApprovalsNew(filepath.Join(dataDir, "approvals"), audit)
	srv.approvals.SetCreateCheck(srv.approvalCreateCheck)
	// One open landing grant request per operation (review 694 R-02), one
	// open rule approval per rule and agentd deployment per host.
	srv.approvals.SetOpenKey(ownerassembly.RuleOpenKey)
	srv.approvals.SetPowerOffTarget(computeassembly.NodesPowerOffTarget)
	ownerassembly.ActionsSetPowerOffTarget(computeassembly.NodesPowerOffTarget)
	// Host cards are claimed only with a ticket owner-exec makes with this key
	// (approvals/ticket.go); unset, none is ever accepted and the feature is off.
	if key := os.Getenv("APPROVAL_TICKET_KEY"); key != "" {
		srv.approvals.SetTicketKey([]byte(key))
	}
	// Recipe cards (approvals/hostrecipes.go): unset, none is approved by the
	// platform. They are read only once the recipe-exec token is installed, so
	// the register can be deployed before it and no card is approved while
	// nothing can claim it.
	if os.Getenv("PLATFORM_RECIPE_EXEC_TOKEN") != "" {
		if err := srv.approvals.LoadHostRecipes(os.Getenv("HOST_RECIPES_FILE"), os.Getenv("HOST_RECIPES_CLASSES")); err != nil {
			slog.Warn("host recipes off", "error", err)
		}
	}
	ownerassembly.ActionsSetRuleChangeLookup(srv.ruleApproveChanges)
	// law_amend cards are checked against the plan domain's register of laws.
	lawDB := func() (eventlog.DB, error) {
		if rt := srv.agentRuntime; rt != nil && rt.api != nil && rt.api.DB != nil {
			return rt.api.DB, nil
		}
		return nil, errors.New("the agent runtime database is not wired")
	}
	lawLookup := lawassembly.DBLawLookup(lawDB)
	ownerassembly.ActionsSetLawCard(&ownerassembly.ActionsLawCard{
		Check: func(ctx context.Context, p map[string]any) error { return lawassembly.CheckLawCard(ctx, lawLookup, p) },
		Summary: func(ctx context.Context, p map[string]any) string {
			return lawassembly.LawCardSummary(ctx, lawLookup, p)
		},
		Read: func(p map[string]any) (any, error) { return lawassembly.ReadLawAmend(p) },
	})
	srv.wireQuestions(dataDir, role.RunsWorkers())
	srv.wireReleasePolicy(releasesSvc, dataDir, role.RunsWorkers())
	srv.wireAgentThreads(dataDir, role, titleStore)
	srv.wireAgentRuntime(role)
	if role.RunsWorkers() {
		// The CI page's domain graph is read ahead of any request (ci_domains.go).
		srv.ciDomainsAhead(context.Background())
		// The map's pool of what it cannot perceive (catalog_wire.go).
		srv.catalogScanAhead(context.Background())
		// The compute domain lets go of CI pods held by a node that stopped answering.
		if srv.cluster != nil {
			computeassembly.NodesStartDeadNodeReclaim(context.Background(), srv.cluster.Service().KubernetesClient)
		}
	}
	if role.RunsAPI() || role.RunsWorkers() {
		srv.delivery.StartRunWindowRecovery()
	}
	srv.wireSessionBindings()
	srv.wireOpsEvents()
	wallrefusal.StartFlush(srv.refusals, srv.bus.db)
	auditstore.Bind(srv.audit, string(config.CurrentRole()), srv.bus.db)
	srv.bindActionExecutors()
	srv.startApprovalLoop(role.RunsWorkers())
	return srv, nil
}

// approvalRetryInterval is how often platform-workers retries approvals left
// approved by a transient refusal and moves lapsed leases to unknown.
const approvalRetryInterval = 15 * time.Second

func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	// Outside Logger and Recoverer, so a recovered panic is counted as the 500 it
	// answers (TD-195).
	r.Use(s.httpMetrics.Middleware(r))
	if s.refusals != nil {
		r.Use(wallrefusal.Middleware(s.refusals, s.auth.CallerName))
	}
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	// Kubernetes requests made while answering HTTP are counted under site
	// "http" (kubemetrics, 2026-11-16: which of the platform's LISTs are page
	// reads and which are its loops).
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(kubemetrics.WithSite(req.Context(), "http")))
		})
	})
	// A request for an action the signed policy covers is run, not answered
	// "call directly" (approvalrules.CoveredRequestRuns).
	r.Use(ownerassembly.RuleCoveredRequestRuns(r, readAndRestore))

	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   []string{"http://127.0.0.1:5180", "http://localhost:5180"},
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "Upgrade", "Connection", "X-Bifrost-Session", "X-Bifrost-View"},
		AllowCredentials: false,
		MaxAge:           300,
	}))

	r.Get("/health", s.handleHealth)
	// Unauthenticated like /health: Prometheus scrapes it, and it exposes only
	// what /api/v1/plugins/*/status already answers anonymously.
	r.Get("/metrics", s.handleMetrics)
	root := r
	r.Route("/api/v1", func(r chi.Router) {
		// One gate for a collector token, before every module mounts
		// (R5:5.5-12 §1.3): it reaches actuation.CollectorRoutes and nothing else.
		r.Use(s.auth.ConfineCollectors(actuation.CollectorAllowed(root, actuation.CollectorRoutes())))
		// L-1 surface. Served here for convenience while platform-api is healthy;
		// cmd/operator-plane serves the same routes off-cluster for when it is not.
		s.mountPlane(r)
		ownerassembly.ApprovalsMount(r, s.auth, s.approvals)
		s.mountQuestions(r)
		s.mountAgentRuntime(r)
		s.mountBus(r)
		// Each domain registers its own routes (mount_<domain>.go).
		s.mountFoundation(r)
		s.mountCatalog(r)
		s.tenant.Mount(r, tenantassembly.Gates{Operator: s.auth.Require(actuation.RoleOperator), Guard: s.guard, GuardIB: s.guardIB, Topology: s.handleTopology})
		s.mountVerification(r)
		s.mountDelivery(r)
		s.mountLineage(r)
		s.mountCoordination(r)
		s.mountOwner(r)
		s.mountCluster(r)
		s.mountDevSessions(r)
	})

	return r
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	// contained_panics is not decoration: a non-zero count means some worker
	// died mid-flight and the surface it feeds may be stale while /health is ok.
	role := config.CurrentRole()
	body := map[string]any{
		"status":           "ok",
		"service":          "bifrost-platform-api",
		"role":             role.String(),
		"background_loops": role.RunsWorkers(),
		"contained_panics": safego.Contained(),
		"operator_plane":   s.operatorPlaneMode(),
		"auth_loaded":      s.authLoaded,
		// What a console needs to know about the platform it talks to: its
		// repository, the namespace this pod runs in, the PROD console's host
		// and the preview origins it may open (clusters.yaml).
		"repo":      "bifrost-platform",
		"namespace": k8sstate.Namespace(),
	}
	if c := s.cfg.DefaultCluster(); c != nil {
		body["console_host"] = c.ObservabilityURLs.ConsoleHost
		body["preview_origins"] = c.ObservabilityURLs.PreviewOrigins
	}
	// Whether the database has this binary's agentrt migrations (TD-411):
	// behind is said here, and the platform keeps serving.
	for k, v := range s.agentRuntimeSchema() {
		body[k] = v
	}
	// Whether this process's runtime routes take agentd's calls: the
	// workers' controller asks it through the Service (review 528 A1b).
	body["agentrt_ready"] = s.agentRuntime != nil && s.agentRuntime.late != nil && s.agentRuntime.late.Ready()
	if h, ok := s.landingHealth.Load().(map[string]any); ok {
		body["landing"] = h
	}
	writeJSON(w, http.StatusOK, body)
}

// operatorPlaneMode tells an operator which process is answering the L-1 routes,
// so a 502 from them is not mistaken for platform-api being down.
func (s *Server) operatorPlaneMode() string {
	if s.planeURL != "" {
		return "proxy:" + s.planeURL
	}
	return "in-process"
}

// probeRoutes are the connectivity reads (probe.Routes).
func (s *Server) probeRoutes() probe.Routes {
	return probe.Routes{Cfg: s.cfg, Prober: s.prober, Snapshot: s.datastoreSnapshot}
}

func (s *Server) datastoreSnapshot(ctx context.Context) *probe.DatastoreSnapshot {
	if s.cluster == nil {
		return nil
	}
	snap := s.cluster.DatastoreSnapshot(ctx)
	return &snap
}

func (s *Server) handleTopology(w http.ResponseWriter, r *http.Request) {
	tenantassembly.TopologyRoute{Cfg: s.cfg, Live: s.liveHosts,
		Matrix: func(ctx context.Context, env config.Environment) probe.MatrixResponse {
			return s.prober.ProbeEnvironmentWithDatastore(ctx, env, s.datastoreSnapshot(ctx))
		}}.ServeHTTP(w, r)
}

// liveHosts reads which machines are cluster nodes and which hosts Prometheus
// scrapes, for the topology answer. Either source may be missing (no cluster
// in a local run, Prometheus down): the answer then keeps what the file says.
func (s *Server) liveHosts(ctx context.Context) tenantassembly.TopologyLive {
	live := tenantassembly.TopologyLive{ClusterNodes: map[string]string{}}
	if s.cluster != nil {
		nodes := s.cluster.ClusterNodes(ctx)
		if nodes.Reachability != probe.ReachFail && len(nodes.Nodes) > 0 {
			live.ClusterKnown = true
			for _, n := range nodes.Nodes {
				if n.InternalIP != "" {
					live.ClusterNodes[n.InternalIP] = n.Name
				}
			}
		}
	}
	if s.telemetry != nil {
		live.Scraped = s.telemetry.ScrapedHosts(ctx)
	}
	return live
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// selfHealthArgoApps is the delivery domain's Argo CD reader in the shape
// self-health declares (computeassembly.SelfHealthArgoApps); nil without a gitops service.
func selfHealthArgoApps(d *deliveryassembly.Built) computeassembly.SelfHealthArgoApps {
	apps := d.ArgoApps()
	if apps == nil {
		return nil
	}
	return func(ctx context.Context) []computeassembly.SelfHealthArgoApp {
		list := apps(ctx)
		out := make([]computeassembly.SelfHealthArgoApp, 0, len(list))
		for _, app := range list {
			out = append(out, computeassembly.SelfHealthArgoApp{Name: app.Name, SyncStatus: app.SyncStatus, HealthStatus: app.HealthStatus})
		}
		return out
	}
}
