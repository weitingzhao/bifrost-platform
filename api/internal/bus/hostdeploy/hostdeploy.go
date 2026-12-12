// Package hostdeploy is the desired version of what runs on the hosts outside
// the cluster (the Mac minis' operator plane), and what each host says it runs.
//
// An approved deploy_host_binary card writes the desired version
// (host.deploy.desired, Desire); the host pulls it itself: the operator plane
// polls GET /api/v1/hosts/{host}/desired, fetches the signed build from the
// registry, swaps and restarts (internal/hostupdate). Nothing here reaches into
// a host: the route answers with the desired versions from the ledger and, read
// when asked, what the host's /health says it runs and how its last update went.
//
//	GET /api/v1/hosts/{host}/desired   viewer: {host, components: {<component>: {desired, running, update}}}
package hostdeploy

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Type is the registered event type of a desired version.
const Type = "host.deploy.desired"

// Ref is where a reader of the event reads the host's desired version.
func Ref(host string) string { return "/api/v1/hosts/" + host + "/desired" }

// ComponentOperatorPlane is the one component a host pulls today.
const ComponentOperatorPlane = "operator-plane"

var (
	hostR      = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,31}$`)
	versionR   = regexp.MustCompile(`^[0-9a-f]{12}$`)
	digestR    = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)
	requestR   = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)
	components = map[string]bool{ComponentOperatorPlane: true}
)

// DefaultPlanes are the hosts' operator planes, by host id; HOST_DEPLOY_PLANES
// (id=url,id=url) replaces them.
var DefaultPlanes = map[string]string{
	"primary": "http://192.168.10.50:8783",
	"standby": "http://192.168.10.52:8783",
}

// PlanesFromEnv is DefaultPlanes, or the hosts HOST_DEPLOY_PLANES names.
func PlanesFromEnv() map[string]string {
	raw := strings.TrimSpace(os.Getenv("HOST_DEPLOY_PLANES"))
	if raw == "" {
		return DefaultPlanes
	}
	out := map[string]string{}
	for _, kv := range strings.Split(raw, ",") {
		id, url, ok := strings.Cut(strings.TrimSpace(kv), "=")
		if ok && hostR.MatchString(id) && strings.HasPrefix(url, "http") {
			out[id] = strings.TrimRight(url, "/")
		}
	}
	return out
}

// Desired is one desired version of a component on a host.
type Desired struct {
	Host      string `json:"host"`
	Component string `json:"component"`
	Version   string `json:"version"`
	Digest    string `json:"digest"`
	RequestID string `json:"request_id"`
}

// Stream is the ledger stream of one host's component.
func Stream(host, component string) string {
	return "hostdeploy:" + host + ":" + component
}

// Body is the event body of d, or why it is refused.
func Body(d Desired) (map[string]any, error) {
	switch {
	case !hostR.MatchString(d.Host):
		return nil, errors.New("host is a host id: a-z, 0-9 and -, at most 32")
	case !components[d.Component]:
		return nil, fmt.Errorf("component is %s", ComponentOperatorPlane)
	case !versionR.MatchString(d.Version):
		return nil, errors.New("version is the build's 12-character commit")
	case !digestR.MatchString(d.Digest):
		return nil, errors.New("digest is sha256:<64 hex>")
	case !requestR.MatchString(d.RequestID):
		return nil, errors.New("request_id is the approval that asked for it")
	}
	return map[string]any{
		"subject": d.Host + "/" + d.Component, "host": d.Host, "component": d.Component,
		"version": d.Version, "digest": d.Digest, "request_id": d.RequestID,
		"ref": Ref(d.Host), "change": "desired",
	}, nil
}

// Desire records d as the writer. The host converges on its own; this returns
// once the ledger holds the desire.
func Desire(ctx context.Context, db eventlog.DB, w actor.Writer, d Desired) (int64, error) {
	body, err := Body(d)
	if err != nil {
		return 0, err
	}
	var id int64
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream(d.Host, d.Component), Type: Type, Actor: w.Actor, Body: body})
		id = a.EventID
		return err
	})
	return id, err
}

// Record is a desired version as the ledger holds it.
type Record struct {
	Version   string `json:"version"`
	Digest    string `json:"digest"`
	RequestID string `json:"request_id"`
	At        string `json:"at"`
	By        string `json:"by"`
}

// Latest is each component's latest desired version on host; a component
// never desired is absent.
func Latest(ctx context.Context, db eventlog.DB, host string) (map[string]Record, error) {
	out := map[string]Record{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		for c := range components {
			row, ok, err := eventlog.Last(ctx, tx, Stream(host, c))
			if err != nil {
				return err
			}
			if !ok || row.Type != Type {
				continue
			}
			str := func(k string) string { s, _ := row.Body[k].(string); return s }
			out[c] = Record{Version: str("version"), Digest: str("digest"), RequestID: str("request_id"), At: row.At.UTC().Format(time.RFC3339), By: row.Actor}
		}
		return nil
	})
	return out, err
}

// Running is what a host's operator plane says it runs, read from its /health.
type Running struct {
	Version string          `json:"version,omitempty"`
	Update  json.RawMessage `json:"update,omitempty"`
	Error   string          `json:"error,omitempty"`
}

// ReadPlane reads base's /health.
func ReadPlane(ctx context.Context, client *http.Client, base string) Running {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/health", nil)
	if err != nil {
		return Running{Error: err.Error()}
	}
	resp, err := client.Do(req)
	if err != nil {
		return Running{Error: "unreachable: " + err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Running{Error: fmt.Sprintf("/health answered %d", resp.StatusCode)}
	}
	var h struct {
		Version string          `json:"version"`
		Update  json.RawMessage `json:"update"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&h); err != nil {
		return Running{Error: "/health is not JSON: " + err.Error()}
	}
	return Running{Version: h.Version, Update: h.Update}
}

// API is the route's dependencies.
type API struct {
	DB     func() eventlog.DB
	Planes map[string]string
	Client *http.Client
}

// Component is one component's desired and running state.
type Component struct {
	Desired *Record  `json:"desired"`
	Running *Running `json:"running"`
	// Converged: the host runs the desired version.
	Converged bool `json:"converged"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// HandleDesired is GET /hosts/{host}/desired.
func (a API) HandleDesired(w http.ResponseWriter, r *http.Request) {
	host := chi.URLParam(r, "host")
	base, known := a.Planes[host]
	if !hostR.MatchString(host) || !known {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown host; hosts are the configured operator planes"})
		return
	}
	db := a.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	latest, err := Latest(r.Context(), db, host)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	client := a.Client
	if client == nil {
		client = http.DefaultClient
	}
	running := ReadPlane(r.Context(), client, base)
	out := map[string]Component{}
	for c := range components {
		comp := Component{}
		if rec, ok := latest[c]; ok {
			comp.Desired = &rec
		}
		if c == ComponentOperatorPlane {
			comp.Running = &running
		}
		comp.Converged = comp.Desired != nil && comp.Running != nil && comp.Running.Version == comp.Desired.Version
		out[c] = comp
	}
	writeJSON(w, http.StatusOK, map[string]any{"host": host, "components": out})
}
