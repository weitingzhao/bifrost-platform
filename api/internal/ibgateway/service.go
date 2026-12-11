package ibgateway

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	"github.com/weitingzhao/bifrost-platform/api/internal/kubeapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
)

// An IB account number, the only identity this API relays for a slot.
var ibAccountID = regexp.MustCompile(`^U[0-9]{6,}$`)

type Service struct {
	cfg     Config
	cluster Kube

	redisOnce sync.Once
	redis     *redis.Client

	trouble troubleCache

	// onAutoRepair hears how an automatic repair ended; the loop may already run when it is set.
	onAutoRepair atomic.Pointer[autoRepairListener]
}

type autoRepairListener func(ctx context.Context, ok bool, message string)

func NewService(clusterSvc Kube) *Service {
	cfg, err := ConfigFromEnv()
	if err != nil {
		cfg = Config{}
	}
	return &Service{cfg: cfg, cluster: clusterSvc}
}

func (s *Service) Status(ctx context.Context) StatusResponse {
	now := time.Now().UTC()
	resp := StatusResponse{
		Reachable:     false,
		Reachability:  probe.ReachUnknown,
		Autonomy:      "L0",
		ConsumerGroup: consumerGroupName,
		Deployment:    DeploymentStatus{Namespace: dataNamespace, Name: gatewayDeployName, Reach: probe.ReachUnknown},
		GeneratedAt:   now,
	}

	if s.cfg.RedisPlatformPass == "" {
		resp.Error = "REDIS_IB_PLATFORM_PASS not configured"
		resp.Hint = "Copy platform password from bifrost-platform-plugin/.env into bifrost-platform/.env"
		resp.Summary = "redis-ib probe unavailable"
		return resp
	}

	deployReach, mode, ready, deployDetail := s.readDeployment(ctx)
	resp.Deployment.Ready = ready
	if ready == "" {
		ready = "not read"
	}
	resp.Deployment.Mode = mode
	resp.Deployment.Reach = deployReach
	resp.Deployment.Detail = deployDetail
	resp.Mode = mode

	ingestor, err := s.redisHGetAll("bifrost:health:ws_ib_ingestor")
	if err != nil {
		resp.RedisReach = probe.ReachFail
		resp.Error = err.Error()
		resp.Hint = "Ensure redis-ib @ data NS admits this namespace on 6379"
		resp.Summary = fmt.Sprintf("redis-ib probe failed · deployment %s", ready)
		return resp
	}
	resp.RedisReach = probe.ReachOK
	resp.IngestorHealth = ingestor

	resp.AccountHealth, _ = s.redisHGetAll("bifrost:health:ws_ib_account_agent")
	resp.OperatorHealth, _ = s.redisHGetAll("bifrost:health:ws_ib_operator")

	resp.SampleContract = s.sampleContract(ctx)
	if resp.SampleContract != "" {
		resp.SampleTick, _ = s.redisGet(tickKeyPrefix + resp.SampleContract)
	}
	snapshot, _ := s.redisGet("ib:account:snapshot:v1")
	resp.AccountSnapshot = snapshotTimeOnly(snapshot)
	resp.Slots = s.readSlots()
	s.explainSlots(ctx, resp.Slots)

	connected := strings.EqualFold(resp.IngestorHealth["connected"], "true")
	// Per-slot keys carry a TTL; the account-agent hash does not and freezes if
	// the gateway hangs (see slotConnectedGauges).
	hostOK := slotConnected(resp.Slots, "host")
	secOK := slotConnected(resp.Slots, "secondary")
	deployOK := deployReach == probe.ReachOK

	resp.Reachable = deployOK && resp.RedisReach == probe.ReachOK && connected
	resp.Reachability = classifyReach(deployOK, connected, hostOK, secOK, mode)
	resp.Summary = fmt.Sprintf("%s · ib-gateway %s · host=%t secondary=%t · redis-ib ok", mode, ready, hostOK, secOK)

	// Socket-quality gate: Redis "connected" alone is not enough for Vendor GO.
	if q := assessSocketFeedQuality(mode, resp.IngestorHealth, resp.AccountHealth, resp.SampleTick, snapshot, s.snapshotStaleSec(), now); q.Reach != probe.ReachOK {
		resp.Reachability = worseReach(resp.Reachability, q.Reach)
		if q.Reach == probe.ReachFail {
			resp.Reachable = false
		}
		resp.Summary = fmt.Sprintf("%s · %s", resp.Summary, q.Reason)
		if resp.Hint == "" {
			resp.Hint = withSlotClientIDs(q.Hint, resp.Slots)
		}
	}

	resp.Cutover = s.readCutoverStatus(ctx)
	return resp
}

func (s *Service) readCutoverStatus(ctx context.Context) *CutoverStatus {
	out := &CutoverStatus{
		LegacySocketRetired: false,
		Reach:               probe.ReachUnknown,
		Environments:        []TradeCutoverEnv{},
	}
	if s.cluster == nil {
		out.Reach = probe.ReachFail
		return out
	}
	clientset, _, err := s.cluster.KubernetesClient()
	if err != nil {
		out.Reach = probe.ReachFail
		return out
	}
	namespaces := s.cluster.AppNamespaces()
	if len(namespaces) == 0 {
		// Nothing declared is not "all retired": say so instead of passing.
		out.Reach = probe.ReachUnknown
		return out
	}
	allRetired := true
	for _, ns := range namespaces {
		env := TradeCutoverEnv{Namespace: ns, Reach: probe.ReachOK}
		replicas := 0
		for _, stsName := range legacyIBStatefulSets {
			sts, stsErr := clientset.AppsV1().StatefulSets(ns).Get(ctx, stsName, metav1.GetOptions{})
			if stsErr != nil {
				continue
			}
			if sts.Spec.Replicas != nil {
				replicas += int(*sts.Spec.Replicas)
			}
		}
		env.LegacyIbReplicas = replicas
		if replicas > 0 {
			allRetired = false
			env.Reach = probe.ReachFail
			env.Detail = fmt.Sprintf("legacy IB socket replicas=%d", replicas)
		} else {
			env.Detail = "legacy IB StatefulSets scaled to 0"
		}
		svc, svcErr := clientset.CoreV1().Services(ns).Get(ctx, "redis-ib", metav1.GetOptions{})
		if svcErr != nil {
			env.RedisIbExternalName = false
			env.Reach = probe.ReachFail
			env.Detail = "redis-ib ExternalName missing"
			allRetired = false
		} else {
			env.RedisIbExternalName = svc.Spec.Type == "ExternalName" &&
				svc.Spec.ExternalName == "redis-ib.data.svc.cluster.local"
			if !env.RedisIbExternalName {
				if env.Reach == probe.ReachOK {
					env.Reach = probe.ReachDegraded
				}
				env.Detail = "redis-ib service not ExternalName → data NS"
			}
		}
		out.Environments = append(out.Environments, env)
	}
	out.LegacySocketRetired = allRetired
	if allRetired {
		out.Reach = probe.ReachOK
	} else {
		out.Reach = probe.ReachFail
	}
	return out
}

func (s *Service) Reconnect(ctx context.Context) (ControlResponse, error) {
	now := time.Now().UTC()
	target := dataNamespace + "/Deployment/" + gatewayDeployName
	staleSec := s.cfg.SnapshotStaleSec
	if staleSec <= 0 {
		staleSec = defaultSnapshotStaleSec
	}

	softAt := now
	softErr := s.sendOperatorCommand(ctx, "reconnect_all", 30*time.Second)
	if softErr == nil && s.waitSnapshotFresh(ctx, 45*time.Second, staleSec) {
		return ControlResponse{
			OK:              true,
			Action:          "ib-gateway.reconnect",
			Target:          target,
			Autonomy:        "L1",
			ActionTaken:     "soft_reconnect",
			SoftReconnectAt: softAt,
			Message:         "soft reconnect_all succeeded; account snapshot refreshed",
			GeneratedAt:     now,
		}, nil
	}

	if s.cluster == nil {
		msg := "cluster service unavailable"
		if softErr != nil {
			msg = fmt.Sprintf("soft reconnect failed: %v; cluster unavailable", softErr)
		}
		return ControlResponse{
			OK: false, Action: "ib-gateway.reconnect", Target: target,
			Autonomy: "L1", ActionTaken: "rollout_restart", Message: msg, GeneratedAt: now,
		}, fmt.Errorf("cluster service unavailable")
	}
	resp, err := s.cluster.RolloutRestart(ctx, kubeapi.RolloutRestartRequest{
		Namespace: dataNamespace,
		Kind:      "Deployment",
		Name:      gatewayDeployName,
	})
	msg := resp.Message
	if softErr != nil {
		msg = fmt.Sprintf("soft reconnect failed (%v); rollout restart: %s", softErr, msg)
	} else {
		msg = fmt.Sprintf("snapshot still stale after soft reconnect; rollout restart: %s", msg)
	}
	return ControlResponse{
		OK:          resp.OK,
		Action:      "ib-gateway.reconnect",
		Target:      resp.Target,
		Autonomy:    "L1",
		ActionTaken: "rollout_restart",
		Message:     msg,
		GeneratedAt: now,
	}, err
}

func (s *Service) SelfHealStatus(ctx context.Context) SelfHealStatusResponse {
	now := time.Now().UTC()
	out := SelfHealStatusResponse{
		Reach:             probe.ReachUnknown,
		Enabled:           true,
		AutoRepairEnabled: s.cfg.AutoRepairEnabled,
		GeneratedAt:       now,
	}
	if s.cfg.RedisPlatformPass == "" {
		out.Reach = probe.ReachFail
		out.Error = "REDIS_IB_PLATFORM_PASS not configured"
		return out
	}
	fields, err := s.redisHGetAll(selfHealRedisKey)
	if err != nil {
		out.Reach = probe.ReachFail
		out.Error = err.Error()
		return out
	}
	out.LastAction = fields["last_action"]
	if v, ok := parseFloatField(fields["last_action_ts"]); ok {
		out.LastActionTS = v
	}
	if v, ok := parseIntField(fields["stale_streak"]); ok {
		out.StaleStreak = v
	}
	if v, ok := parseFloatField(fields["cooldown_until"]); ok {
		out.CooldownUntil = v
	}
	out.Reason = fields["reason"]
	if fields["enabled"] == "" {
		out.Enabled = true
	} else {
		out.Enabled = strings.EqualFold(fields["enabled"], "true") || fields["enabled"] == "1"
	}
	out.RolloutRecommended = strings.EqualFold(fields["rollout_recommended"], "true") || fields["rollout_recommended"] == "1"
	if v, ok := parseFloatField(fields["snapshot_age_sec"]); ok {
		out.SnapshotAgeSec = v
	}
	snapRaw, _ := s.redisGet(accountSnapshotKey)
	if age, ok := snapshotAgeSec(snapRaw, now); ok {
		out.SnapshotAgeSec = age
	}
	out.Reach = probe.ReachOK
	return out
}

func (s *Service) SetSelfHealEnabled(_ context.Context, enabled bool) (ControlResponse, error) {
	now := time.Now().UTC()
	key := selfHealRedisKey
	if s.cfg.RedisPlatformPass == "" {
		return ControlResponse{
			OK: false, Action: "ib-gateway.self-heal", Target: key,
			Autonomy: "L1", Message: "REDIS_IB_PLATFORM_PASS not configured", GeneratedAt: now,
		}, fmt.Errorf("REDIS_IB_PLATFORM_PASS not configured")
	}
	val := "false"
	if enabled {
		val = "true"
	}
	if err := s.redisHSet(key, "enabled", val, "updated_at", fmt.Sprintf("%d", now.Unix())); err != nil {
		return ControlResponse{
			OK: false, Action: "ib-gateway.self-heal", Target: key,
			Autonomy: "L1", Message: err.Error(), GeneratedAt: now,
		}, err
	}
	state := "disabled"
	if enabled {
		state = "enabled"
	}
	return ControlResponse{
		OK: true, Action: "ib-gateway.self-heal", Target: key,
		Autonomy: "L1", Message: fmt.Sprintf("plugin self-heal %s", state), GeneratedAt: now,
	}, nil
}

func parseFloatField(raw string) (float64, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, false
	}
	var f float64
	if _, err := fmt.Sscanf(raw, "%f", &f); err != nil {
		return 0, false
	}
	return f, true
}

func parseIntField(raw string) (int, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, false
	}
	var n int
	if _, err := fmt.Sscanf(raw, "%d", &n); err != nil {
		return 0, false
	}
	return n, true
}

func (s *Service) SetMaintenance(_ context.Context, req ControlRequest) (ControlResponse, error) {
	now := time.Now().UTC()
	// No default. This used to fall back to a hardcoded Trade account, so an
	// omitted field silently toggled maintenance on whichever account the
	// platform happened to have compiled in. Callers name the account — the
	// Console reads it from the slot list — and the platform carries none.
	accountID := strings.TrimSpace(req.AccountID)
	if !ibAccountID.MatchString(accountID) {
		return ControlResponse{
			OK: false, Action: "ib-gateway.maintenance", Target: "ib:control:",
			Autonomy: "L1", Message: "account_id must be an IB account number", GeneratedAt: now,
		}, fmt.Errorf("account_id must be an IB account number")
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	key := "ib:control:" + accountID
	payload := fmt.Sprintf(`{"maintenance":%t,"updated_at":%d,"source":"platform-api"}`, enabled, now.Unix())
	if s.cfg.RedisPlatformPass == "" {
		return ControlResponse{
			OK: false, Action: "ib-gateway.maintenance", Target: key,
			Autonomy: "L1", Message: "REDIS_IB_PLATFORM_PASS not configured", GeneratedAt: now,
		}, fmt.Errorf("REDIS_IB_PLATFORM_PASS not configured")
	}
	if err := s.redisSet(key, payload, time.Hour); err != nil {
		return ControlResponse{
			OK: false, Action: "ib-gateway.maintenance", Target: key,
			Autonomy: "L1", Message: err.Error(), GeneratedAt: now,
		}, err
	}
	state := "enabled"
	if !enabled {
		state = "cleared"
	}
	return ControlResponse{
		OK: true, Action: "ib-gateway.maintenance", Target: key,
		Autonomy: "L1", Message: fmt.Sprintf("maintenance %s for account %s", state, accountID), GeneratedAt: now,
	}, nil
}

func (s *Service) readDeployment(ctx context.Context) (probe.Reachability, string, string, string) {
	if s.cluster == nil {
		return probe.ReachFail, "mock", "", "cluster service unavailable"
	}
	clientset, _, err := s.cluster.KubernetesClient()
	if err != nil {
		return probe.ReachFail, "unknown", "", err.Error()
	}
	deploy, err := clientset.AppsV1().Deployments(dataNamespace).Get(ctx, gatewayDeployName, metav1.GetOptions{})
	if err != nil {
		return probe.ReachFail, "unknown", "", err.Error()
	}
	mode := "mock"
	if cm, cmErr := clientset.CoreV1().ConfigMaps(dataNamespace).Get(ctx, configMapName, metav1.GetOptions{}); cmErr == nil {
		if m := strings.TrimSpace(cm.Data["mode"]); m != "" {
			mode = m
		}
	}
	replicas := int32(0)
	if deploy.Spec.Replicas != nil {
		replicas = *deploy.Spec.Replicas
	}
	ready := fmt.Sprintf("%d/%d", deploy.Status.ReadyReplicas, replicas)
	reach := probe.ReachOK
	detail := "deployment ready"
	if deploy.Status.ReadyReplicas < replicas {
		reach = probe.ReachDegraded
		detail = "deployment progressing"
	}
	if replicas > 0 && deploy.Status.AvailableReplicas == 0 {
		reach = probe.ReachFail
		detail = "deployment unavailable"
	}
	return reach, mode, ready, detail
}

// slotHealth is what the gateway publishes per slot under ib:health:<account>.
type slotHealth struct {
	Status    string `json:"status"`
	AccountID string `json:"account_id"`
	Slot      string `json:"slot"`
	ClientID  int    `json:"client_id"`
}

// Host first: the Console and the Trade panel read slots in this order.
var slotRank = map[string]int{"host": 0, "secondary": 1}

// readSlots discovers the slots from the keys the gateway actually writes.
//
// It used to build those keys from two hardcoded Trade account numbers. The
// platform should not carry Trade's account ids at all, and the moment the
// gateway's configured identity differed from what was compiled in here, every
// slot reported "no ib:health key" — which is exactly what the cluster showed:
// the gateway's live ConfigMap still names a TWS login where the repo has long
// since moved to account numbers, so neither key was ever found.
//
// Discovery makes the mismatch impossible: whatever identity the gateway is
// configured with, it names its own slot in the payload.
func (s *Service) readSlots() []SlotStatus {
	keys, err := s.redisScanKeys("ib:health:*")
	if err != nil {
		return nil
	}
	out := make([]SlotStatus, 0, len(keys))
	for _, key := range keys {
		raw, getErr := s.redisGet(key)
		if getErr != nil || raw == "" {
			continue
		}
		var h slotHealth
		if json.Unmarshal([]byte(raw), &h) != nil {
			continue
		}
		if h.Slot == "" {
			// Nothing to attribute it to; a slot-less key is not a slot.
			continue
		}
		slot := SlotStatus{Slot: h.Slot, ClientID: h.ClientID, Reach: probe.ReachUnknown}
		// Account identity is the IB account number (决定 2026-09-06). A
		// gateway still configured with a TWS login name must not have it
		// relayed out through this API.
		if ibAccountID.MatchString(h.AccountID) {
			slot.AccountID = h.AccountID
		} else {
			slot.Detail = "gateway reports a login name, not an IB account number — fix its config"
		}
		slot.Connected = h.Status == "connected"
		switch {
		case slot.Connected:
			slot.Status = "connected"
			slot.Reach = probe.ReachOK
		case h.Status != "":
			slot.Status = h.Status
			slot.Reach = probe.ReachDegraded
		default:
			slot.Status = "unknown"
		}
		out = append(out, slot)
	}
	sortSlots(out)
	return out
}

// sortSlots puts host first, then secondary, then anything the gateway grows.
func sortSlots(out []SlotStatus) {
	sort.Slice(out, func(i, j int) bool {
		ri, oki := slotRank[out[i].Slot]
		rj, okj := slotRank[out[j].Slot]
		if oki != okj {
			return oki
		}
		if oki && ri != rj {
			return ri < rj
		}
		return out[i].Slot < out[j].Slot
	})
}

func classifyReach(deployOK, ingestorOK, hostOK, secOK bool, mode string) probe.Reachability {
	if !deployOK || !ingestorOK {
		return probe.ReachFail
	}
	if mode == "live" && (!hostOK || !secOK) {
		return probe.ReachDegraded
	}
	if !hostOK {
		return probe.ReachDegraded
	}
	return probe.ReachOK
}

type feedQuality struct {
	Reach  probe.Reachability
	Reason string
	Hint   string
}

func worseReach(a, b probe.Reachability) probe.Reachability {
	order := map[probe.Reachability]int{
		probe.ReachOK:       0,
		probe.ReachUnknown:  1,
		probe.ReachDegraded: 2,
		probe.ReachFail:     3,
	}
	if order[b] > order[a] {
		return b
	}
	return a
}

// noClientIDHint is the hint when no TWS API session has a client id;
// withSlotClientIDs names the ids the gateway slots report.
const noClientIDHint = "On Win11 TWS: API Clients should show the Platform's client ids. Verify TrustedIPs + Enable Socket Clients."

// withSlotClientIDs puts the client ids the slots' heartbeats report into
// noClientIDHint, so the hint names what is configured, not a copy of it.
func withSlotClientIDs(hint string, slots []SlotStatus) string {
	if hint != noClientIDHint {
		return hint
	}
	var ids []string
	for _, sl := range slots {
		if sl.ClientID > 0 {
			ids = append(ids, strconv.Itoa(sl.ClientID))
		}
	}
	if len(ids) == 0 {
		return hint
	}
	return fmt.Sprintf("On Win11 TWS: API Clients should show the Platform's client ids (%s). Verify TrustedIPs + Enable Socket Clients.", strings.Join(ids, ", "))
}

// assessSocketFeedQuality downgrades optimistic Redis "connected" when heartbeat/tick/
// account-snapshot evidence shows the TWS API socket is not delivering a live session.
func assessSocketFeedQuality(
	mode string,
	ingestor, account map[string]string,
	sampleTick string,
	accountSnapshot string,
	staleSec float64,
	now time.Time,
) feedQuality {
	if !strings.EqualFold(mode, "live") {
		return feedQuality{Reach: probe.ReachOK}
	}
	connected := strings.EqualFold(ingestor["connected"], "true")
	if !connected {
		return feedQuality{
			Reach:  probe.ReachFail,
			Reason: "ingestor not connected",
			Hint:   "Check TWS API on .30/.32 (port 7496) and TrustedIPs for K3s nodes (.73/.54/.56)",
		}
	}
	cid := strings.TrimSpace(ingestor["client_id"])
	if cid == "" || cid == "0" {
		hostCID := strings.TrimSpace(account["host_client_id"])
		if hostCID == "" || hostCID == "0" {
			return feedQuality{
				Reach:  probe.ReachFail,
				Reason: "connected flag set but no client_id — TWS API session missing",
				Hint:   noClientIDHint,
			}
		}
	}
	// Ghost-session detector: plugin may keep ib_insync "connected" while TWS has no
	// live API clients — managedAccounts / account snapshot stay empty.
	if q := assessAccountSnapshotQuality(accountSnapshot, staleSec, now); q.Reach != probe.ReachOK {
		return q
	}
	if age, ok := parseUnixAgeSec(ingestor["last_msg_ts"], now); ok && age > staleSec {
		return feedQuality{
			Reach:  probe.ReachFail,
			Reason: fmt.Sprintf("IB socket heartbeat stale (%.0fs)", age),
			Hint:   "Redis health still marked connected but last_msg is stale — treat as dead TWS API socket",
		}
	}
	if age, ok := parseUnixAgeSec(account["last_msg_ts"], now); ok && age > staleSec {
		return feedQuality{
			Reach:  probe.ReachFail,
			Reason: fmt.Sprintf("IB account heartbeat stale (%.0fs)", age),
			Hint:   "Account-agent last_msg stale — Host/Secondary TWS API session likely down",
		}
	}
	tick := strings.TrimSpace(sampleTick)
	if tick == "" {
		return feedQuality{
			Reach:  probe.ReachDegraded,
			Reason: "no sample tick on redis-ib",
			Hint:   "Deployment may be up but market-data path from TWS is empty",
		}
	}
	bid, ask, last, tickTS, tickOK := parseSampleTick(tick)
	if !tickOK {
		return feedQuality{
			Reach:  probe.ReachDegraded,
			Reason: "sample tick unparseable",
		}
	}
	if tickTS > 0 {
		age := float64(now.Unix()) - tickTS
		if tickTS > 1e12 {
			age = float64(now.UnixMilli()) - tickTS
			age = age / 1000
		}
		if age > 2*staleSec {
			return feedQuality{
				Reach:  probe.ReachFail,
				Reason: fmt.Sprintf("sample tick stale (%.0fs) — socket not delivering", age),
				Hint:   "Fresh Redis connected flag with frozen tick usually means TWS API client is not live",
			}
		}
	}
	if inUSEquityRTH(now) && bid <= 0 && ask <= 0 {
		reason := "RTH but no usable BBO (bid/ask≤0)"
		if last > 0 {
			reason += fmt.Sprintf(" · last=%.2f only", last)
		}
		return feedQuality{
			Reach:  probe.ReachFail,
			Reason: reason,
			Hint:   "During market hours missing BBO strongly indicates TWS socket/market-data failure — check API Clients on .30/.32",
		}
	}
	return feedQuality{Reach: probe.ReachOK}
}

// snapshotTimeOnly is what the status answer carries of the account snapshot:
// when it was written. The route answers without a login and the snapshot holds
// balances and positions, which do not leave this package (CORE-1 二). Empty
// when there is no snapshot or it does not parse.
func snapshotTimeOnly(raw string) string {
	var m struct {
		UpdatedAt float64 `json:"updated_at"`
	}
	if json.Unmarshal([]byte(raw), &m) != nil || m.UpdatedAt <= 0 {
		return ""
	}
	b, err := json.Marshal(m)
	if err != nil {
		return ""
	}
	return string(b)
}

// assessAccountSnapshotQuality fails when Redis claims a live IB session but the
// account snapshot has zero managed accounts (ghost / half-dead TWS API client).
func assessAccountSnapshotQuality(raw string, staleSec float64, now time.Time) feedQuality {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return feedQuality{
			Reach:  probe.ReachFail,
			Reason: "no account snapshot on redis-ib — TWS API session not verified",
			Hint:   "IB Gateway writes ib:account:snapshot:v1 every market loop; missing key means socket path is dead",
		}
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		return feedQuality{
			Reach:  probe.ReachDegraded,
			Reason: "account snapshot unparseable",
		}
	}
	if updated, ok := asFloatOK(m["updated_at"]); ok {
		age := float64(now.Unix()) - updated
		if age > staleSec {
			return feedQuality{
				Reach:  probe.ReachFail,
				Reason: fmt.Sprintf("account snapshot stale (%.0fs)", age),
				Hint:   "Snapshot not refreshing — treat as dead TWS API client",
			}
		}
	}
	accounts, _ := m["accounts_snapshot"].([]any)
	if len(accounts) == 0 {
		hostClaim := truthy(m["host_connected"])
		secClaim := truthy(m["secondary_connected"])
		if hostClaim || secClaim {
			return feedQuality{
				Reach:  probe.ReachFail,
				Reason: "connected but accounts_snapshot empty — ghost TWS API client",
				Hint:   "Plugin claims Host/Secondary connected but managedAccounts is empty. TWS API Clients on .30/.32 likely show no session — reconnect IB Gateway / verify Socket Client.",
			}
		}
		return feedQuality{
			Reach:  probe.ReachFail,
			Reason: "account snapshot has no managed accounts",
			Hint:   "TWS API session not delivering account data",
		}
	}
	return feedQuality{Reach: probe.ReachOK}
}

func truthy(v any) bool {
	switch t := v.(type) {
	case bool:
		return t
	case string:
		return strings.EqualFold(t, "true") || t == "1"
	case float64:
		return t != 0
	default:
		return false
	}
}

func asFloatOK(v any) (float64, bool) {
	f := asFloat(v)
	if v == nil {
		return 0, false
	}
	switch v.(type) {
	case float64, float32, int, int64, json.Number, string:
		return f, true
	default:
		return 0, false
	}
}

func parseUnixAgeSec(raw string, now time.Time) (float64, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, false
	}
	var ts float64
	if _, err := fmt.Sscanf(raw, "%f", &ts); err != nil {
		return 0, false
	}
	if ts > 1e12 { // ms
		ts = ts / 1000
	}
	return float64(now.Unix()) - ts, true
}

func parseSampleTick(raw string) (bid, ask, last, ts float64, ok bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw[0] != '{' {
		return 0, 0, 0, 0, false
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		return 0, 0, 0, 0, false
	}
	bid = asFloat(m["bid"])
	ask = asFloat(m["ask"])
	last = asFloat(m["last"])
	ts = asFloat(m["ts"])
	return bid, ask, last, ts, true
}

func asFloat(v any) float64 {
	switch t := v.(type) {
	case float64:
		return t
	case float32:
		return float64(t)
	case int:
		return float64(t)
	case int64:
		return float64(t)
	case json.Number:
		f, _ := t.Float64()
		return f
	case string:
		var f float64
		_, _ = fmt.Sscanf(t, "%f", &f)
		return f
	default:
		return 0
	}
}

// inUSEquityRTH approximates America/New_York regular session Mon–Fri 09:30–16:00.
func inUSEquityRTH(now time.Time) bool {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		loc = time.FixedZone("EST", -5*3600)
	}
	local := now.In(loc)
	wd := local.Weekday()
	if wd == time.Saturday || wd == time.Sunday {
		return false
	}
	mins := local.Hour()*60 + local.Minute()
	return mins >= 9*60+30 && mins < 16*60
}

// snapshotStaleSec is OPS_IB_SNAPSHOT_STALE_SEC (default 90): a heartbeat or
// account snapshot older than this is stale, a sample tick older than twice
// it is.
func (s *Service) snapshotStaleSec() float64 {
	if s.cfg.SnapshotStaleSec > 0 {
		return s.cfg.SnapshotStaleSec
	}
	return defaultSnapshotStaleSec
}
