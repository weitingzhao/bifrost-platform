package actuation

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

type AuditRecord struct {
	ID    string    `json:"id"`
	At    time.Time `json:"at"`
	Actor string    `json:"actor"`
	Role  Role      `json:"role"`
	// Origin is who acted: human, agent, system, or unknown (see OriginOf).
	Origin string `json:"origin,omitempty"`
	Action string `json:"action"`
	Target string `json:"target"`
	Status string `json:"status"`
	Detail string `json:"detail"`
}

type AuditLog struct {
	mu        sync.Mutex
	path      string
	records   []AuditRecord
	observers []func(AuditRecord)
	// table reads the stored records newest first, before a record id (0:
	// the newest); nil until a store is bound (UseTable).
	table func(ctx context.Context, before int64, limit int) ([]AuditRecord, bool, error)
	// stored says the table takes the records now; while it does, the
	// document is no longer rewritten and keeps the records from before the
	// table began (TD-602). nil: the document is written as before.
	stored func() bool
	// also lists the records other processes keep (the workers pod's audit,
	// read by the api pod that serves GET /audit)
	alsoList []string
}

const maxAuditRecords = 500

// AlsoList makes HandleList merge the records stored at these paths (written by
// another process with its own AuditLog) into its answer.
func (l *AuditLog) AlsoList(paths ...string) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.alsoList = append(l.alsoList, paths...)
}

// emit writes one log line per record: the stored audit keeps the last
// maxAuditRecords, the log pipeline (Loki) keeps the long tail (TD-196).
func emit(r AuditRecord) {
	slog.Info("audit", "actor", r.Actor, "role", r.Role, "action", r.Action,
		"target", r.Target, "status", r.Status, "detail", r.Detail)
}

// OnRecord adds fn to those told of each record as it is written, on the
// caller's goroutine: it must not block.
func (l *AuditLog) OnRecord(fn func(AuditRecord)) {
	if l == nil {
		return
	}
	l.mu.Lock()
	l.observers = append(l.observers, fn)
	l.mu.Unlock()
}

func (l *AuditLog) tell(r AuditRecord) {
	l.mu.Lock()
	fns := make([]func(AuditRecord), len(l.observers))
	copy(fns, l.observers)
	l.mu.Unlock()
	for _, fn := range fns {
		fn(r)
	}
}

// UseTable binds the stored records GET /audit?source=table reads: every
// record, not only the document's last maxAuditRecords.
func (l *AuditLog) UseTable(read func(ctx context.Context, before int64, limit int) ([]AuditRecord, bool, error)) {
	if l == nil {
		return
	}
	l.mu.Lock()
	l.table = read
	l.mu.Unlock()
}

func NewAuditLog(path string) *AuditLog {
	if path == "" {
		path = os.Getenv("PLATFORM_AUDIT_LOG")
	}
	log := &AuditLog{path: path}
	_ = log.load()
	return log
}

func (l *AuditLog) Record(r *http.Request, action, target, status, detail string) {
	if l == nil {
		return
	}
	detail = notice.Redact(detail)
	principal := PrincipalFromContext(r.Context())
	record := AuditRecord{
		ID:     fmt.Sprintf("%d", time.Now().UTC().UnixNano()),
		At:     time.Now().UTC(),
		Actor:  principal.Name,
		Role:   principal.Role,
		Origin: OriginOf(principal),
		Action: action,
		Target: target,
		Status: status,
		Detail: detail,
	}
	emit(record)
	l.tell(record)
	l.mu.Lock()
	defer l.mu.Unlock()
	l.records = append([]AuditRecord{record}, l.records...)
	if len(l.records) > maxAuditRecords {
		l.records = l.records[:maxAuditRecords]
	}
	l.saveLocked()
}

func (l *AuditLog) RecordDirect(actor string, role Role, action, target, status, detail string) {
	if l == nil {
		return
	}
	detail = notice.Redact(detail)
	record := AuditRecord{
		ID:     fmt.Sprintf("%d", time.Now().UTC().UnixNano()),
		At:     time.Now().UTC(),
		Actor:  actor,
		Role:   role,
		Origin: directOrigin(actor, role),
		Action: action,
		Target: target,
		Status: status,
		Detail: detail,
	}
	emit(record)
	l.tell(record)
	l.mu.Lock()
	defer l.mu.Unlock()
	l.records = append([]AuditRecord{record}, l.records...)
	if len(l.records) > maxAuditRecords {
		l.records = l.records[:maxAuditRecords]
	}
	l.saveLocked()
}

// Has reports whether this log holds a record of the action on the target.
// It reads what was loaded and recorded by this process: a loop that records
// once per subject asks it after a restart instead of recording again.
func (l *AuditLog) Has(action, target string) bool {
	if l == nil {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, r := range l.records {
		if r.Action == action && r.Target == target {
			return true
		}
	}
	return false
}

type AuditAppendRequest struct {
	Actor  string `json:"actor"`
	Action string `json:"action"`
	Target string `json:"target"`
	Status string `json:"status"`
	Detail string `json:"detail"`
}

// HandleAppend ingests satellite actuation records (Trade api-monitor market-ingest).
// Requires operator Bearer token; role comes from the authenticated principal.
func (l *AuditLog) HandleAppend(w http.ResponseWriter, r *http.Request) {
	if l == nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "audit log not configured"})
		return
	}
	var body AuditAppendRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		if err == io.EOF {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "empty body"})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json body"})
		return
	}
	if strings.TrimSpace(body.Action) == "" || strings.TrimSpace(body.Target) == "" || strings.TrimSpace(body.Status) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "action, target, and status are required"})
		return
	}
	principal := PrincipalFromContext(r.Context())
	actor := strings.TrimSpace(body.Actor)
	if actor == "" {
		actor = principal.Name
	}
	record := AuditRecord{
		ID:     fmt.Sprintf("%d", time.Now().UTC().UnixNano()),
		At:     time.Now().UTC(),
		Actor:  actor,
		Role:   principal.Role,
		Action: strings.TrimSpace(body.Action),
		Target: strings.TrimSpace(body.Target),
		Status: strings.TrimSpace(body.Status),
		Detail: body.Detail,
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.records = append([]AuditRecord{record}, l.records...)
	if len(l.records) > 500 {
		l.records = l.records[:500]
	}
	l.saveLocked()
	writeJSON(w, http.StatusOK, map[string]any{"id": record.ID, "at": record.At})
}

// HandleList answers GET /audit. The stored table is the default when it is
// bound: newest first, and when it holds fewer than the limit, the records
// the document keeps from before the table began follow. source=configmap
// reads only the document (and the other processes' files); source=table
// only the table, paged.
func (l *AuditLog) HandleList(w http.ResponseWriter, r *http.Request) {
	source := ""
	if r != nil {
		source = r.URL.Query().Get("source")
	}
	if source == "table" {
		l.handleTable(w, r)
		return
	}
	records := l.documentRecords()
	if source != "configmap" {
		if merged, ok := l.tableThenDocument(r, records); ok {
			records = merged
		}
	}
	if records == nil {
		records = []AuditRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"records": records})
}

// tableThenDocument reads the newest maxAuditRecords from the table and,
// when the table runs out first, continues with the document's records older
// than the table's oldest. false when no table is bound or it failed; the
// caller then answers from the document alone.
func (l *AuditLog) tableThenDocument(r *http.Request, document []AuditRecord) ([]AuditRecord, bool) {
	l.mu.Lock()
	read := l.table
	l.mu.Unlock()
	if read == nil || r == nil {
		return nil, false
	}
	rows, more, err := read(r.Context(), 0, maxAuditRecords)
	if err != nil {
		slog.Warn("audit table read failed; answering from the document", "error", err.Error())
		return nil, false
	}
	if more || len(rows) >= maxAuditRecords || len(rows) == 0 {
		if len(rows) == 0 {
			return document, true
		}
		return rows, true
	}
	oldest := rows[len(rows)-1].At
	seen := make(map[string]bool, len(rows))
	for _, x := range rows {
		seen[x.ID+"|"+x.Action] = true
	}
	out := rows
	for _, x := range document {
		if len(out) >= maxAuditRecords {
			break
		}
		if seen[x.ID+"|"+x.Action] || !x.At.Before(oldest) {
			continue
		}
		out = append(out, x)
	}
	return out, true
}

// documentRecords is the document's records merged with the other
// processes' files, newest first, at most maxAuditRecords.
func (l *AuditLog) documentRecords() []AuditRecord {
	l.mu.Lock()
	records := append([]AuditRecord(nil), l.records...)
	others := append([]string(nil), l.alsoList...)
	l.mu.Unlock()
	if len(others) > 0 {
		seen := make(map[string]bool, len(records))
		for _, r := range records {
			seen[r.ID+"|"+r.Action] = true
		}
		for _, path := range others {
			data, err := statefile.ReadFile(path)
			if err != nil {
				continue
			}
			var more []AuditRecord
			if json.Unmarshal(data, &more) != nil {
				continue
			}
			for _, r := range more {
				if !seen[r.ID+"|"+r.Action] {
					seen[r.ID+"|"+r.Action] = true
					records = append(records, r)
				}
			}
		}
		sort.SliceStable(records, func(i, j int) bool { return records[i].At.After(records[j].At) })
		if len(records) > maxAuditRecords {
			records = records[:maxAuditRecords]
		}
	}
	return records
}

func (l *AuditLog) load() error {
	if l.path == "" {
		return nil
	}
	data, err := statefile.ReadFile(l.path)
	if err != nil {
		return nil
	}
	var records []AuditRecord
	if err := json.Unmarshal(data, &records); err != nil {
		return err
	}
	l.records = records
	return nil
}

// StoreInTable stops rewriting the document while stored reports true: the
// records then live in the table (UseTable reads it), and the document stays
// as the archive of what came before the table. While stored is false (the
// database not connected) the document is written as before.
func (l *AuditLog) StoreInTable(stored func() bool) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.stored = stored
}

// saveLocked writes the records to the log's file and says so when it could
// not: the record was emitted and is held in memory, but a restart loses it,
// and nobody would know. The action itself is not failed for it.
func (l *AuditLog) saveLocked() {
	if l.stored != nil && l.stored() {
		return
	}
	if err := l.persistLocked(); err != nil {
		slog.Error("audit log not written to its file", "path", l.path, "held_in_memory", len(l.records), "error", err.Error())
	}
}

func (l *AuditLog) persistLocked() error {
	if l.path == "" {
		return nil
	}
	data, err := json.MarshalIndent(l.records, "", "  ")
	if err != nil {
		return err
	}
	return statefile.WriteFile(l.path, data, 0o600)
}

// The origins of an audit record.
const (
	OriginHuman   = "human"
	OriginAgent   = "agent"
	OriginSystem  = "system"
	OriginUnknown = "unknown"
)

var origins = map[string]bool{OriginHuman: true, OriginAgent: true, OriginSystem: true}

// OriginOf is who a request's principal is: what the token file declares;
// otherwise agent for the roles and names only agents hold (agentd,
// executor, intake, seat:); otherwise unknown.
func OriginOf(p Principal) string {
	if p.Origin != "" {
		return p.Origin
	}
	switch {
	case p.Role == RoleAgentd, p.Role == RoleExecutor, p.Role == RoleIntake,
		strings.HasPrefix(p.Name, SeatPrefix):
		return OriginAgent
	}
	return OriginUnknown
}

// systemActors are the names the platform's own loops record under.
var systemActors = map[string]bool{"platform": true, "controller": true, "platform-auto-repair": true}

// directOrigin is the origin of a record written without a request: system
// for the platform's own loops, agent for an agent's name, otherwise unknown.
func directOrigin(actor string, role Role) string {
	if systemActors[actor] {
		return OriginSystem
	}
	return OriginOf(Principal{Name: actor, Role: role})
}

// handleTable answers GET /audit?source=table[&before=<id>][&limit=<n>] from
// the bound store: {records, more}. 503 when no store is bound.
func (l *AuditLog) handleTable(w http.ResponseWriter, r *http.Request) {
	l.mu.Lock()
	read := l.table
	l.mu.Unlock()
	if read == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the audit table is not bound in this process"})
		return
	}
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = maxAuditRecords
	}
	if limit > 1000 {
		limit = 1000
	}
	records, more, err := read(r.Context(), before, limit)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if records == nil {
		records = []AuditRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"records": records, "more": more})
}
