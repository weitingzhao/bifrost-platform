// Command ledgerdiff computes every ledger item again from a snapshot of
// PROD's ledger reads (GET /api/v1/agentrt/ledger/snapshot, saved by the MCP
// tool save_ledger_snapshot) with this build's code, and lists the items
// whose delivery, status or unread would change, before the build is
// released (5-approvals/I38).
//
//	go run ./cmd/ledgerdiff -snapshot snap.json          # this build vs what PROD served
//	go run ./cmd/ledgerdiff -snapshot snap.json -cold    # the first minute after a restart
//	go run ./cmd/ledgerdiff -snapshot snap.json -out a.json; (other build) -against a.json
//	go run ./cmd/ledgerdiff -snapshot snap.json -serve 127.0.0.1:8791
//
// -serve answers GET /api/v1/agentrt/ledger/lines and
// /api/v1/agentrt/ledger/lines/{line} from the snapshot with this build's
// code (a local Console reads them; nothing is written). Exit status 0 with
// no change, 1 when items change, 2 on error.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/ledger"
)

func main() {
	snap := flag.String("snapshot", "", "the snapshot file (required)")
	cold := flag.Bool("cold", false, "read as a process just started: commits and release steps not read, the recorded deliveries only")
	served := flag.Bool("served-commits", false, "read the commits as PROD served them (its own gitops reach) instead of applying this build's reach")
	against := flag.String("against", "", "compare with another build's -out file instead of what PROD served")
	out := flag.String("out", "", "also write this build's items to this file")
	asJSON := flag.Bool("json", false, "print the changes as JSON")
	serve := flag.String("serve", "", "serve the ledger's GET routes from the snapshot on this address")
	flag.Parse()
	if *snap == "" {
		fmt.Fprintln(os.Stderr, "ledgerdiff: -snapshot is required")
		os.Exit(2)
	}
	s, err := readSnapshot(*snap)
	if err != nil {
		fmt.Fprintln(os.Stderr, "ledgerdiff:", err)
		os.Exit(2)
	}
	o := ledger.ReplayOptions{Cold: *cold, ServedCommits: *served}
	if *serve != "" {
		if err := serveSnapshot(*serve, s, o); err != nil {
			fmt.Fprintln(os.Stderr, "ledgerdiff:", err)
			os.Exit(2)
		}
		return
	}
	after, err := ledger.Replay(context.Background(), s, o)
	if err != nil {
		fmt.Fprintln(os.Stderr, "ledgerdiff:", err)
		os.Exit(2)
	}
	if *out != "" {
		if err := writeJSON(*out, after); err != nil {
			fmt.Fprintln(os.Stderr, "ledgerdiff:", err)
			os.Exit(2)
		}
	}
	before, what := s.Items, "PROD served at "+s.TakenAt.Format(time.RFC3339)
	if *against != "" {
		if before, err = readItems(*against); err != nil {
			fmt.Fprintln(os.Stderr, "ledgerdiff:", err)
			os.Exit(2)
		}
		what = *against
	}
	changes := ledger.Diff(before, after)
	if *asJSON {
		_ = json.NewEncoder(os.Stdout).Encode(changes)
	} else {
		report(os.Stdout, s, o, what, before, after, changes)
	}
	if len(changes) > 0 {
		os.Exit(1)
	}
}

func readSnapshot(path string) (ledger.Snapshot, error) {
	var s ledger.Snapshot
	b, err := os.ReadFile(path)
	if err != nil {
		return s, err
	}
	// A saved engine envelope keeps the snapshot under data.
	var env struct {
		Data json.RawMessage `json:"data"`
	}
	if json.Unmarshal(b, &env) == nil && len(env.Data) > 0 && env.Data[0] == '{' {
		b = env.Data
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return s, fmt.Errorf("%s: %w", path, err)
	}
	return s, nil
}

func readItems(path string) (map[string]ledger.ItemOut, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var m map[string]ledger.ItemOut
	return m, json.Unmarshal(b, &m)
}

func writeJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}

func delivered(m map[string]ledger.ItemOut) (n, unread int) {
	for _, it := range m {
		if it.Delivered {
			n++
		}
		if it.Unread {
			unread++
		}
	}
	return n, unread
}

func report(w io.Writer, s ledger.Snapshot, o ledger.ReplayOptions, what string, before, after map[string]ledger.ItemOut, changes []ledger.Change) {
	mode := "warm"
	if o.Cold {
		mode = "cold"
	}
	if s.Commits.Err != "" && !o.Cold {
		fmt.Fprintf(w, "note: PROD read no commits when the snapshot was taken (%s); take it again once the lineage is read\n", s.Commits.Err)
	}
	bd, bu := delivered(before)
	ad, au := delivered(after)
	fmt.Fprintf(w, "this build (%s) against %s: %d items; delivered %d -> %d, unread %d -> %d; %d change(s)\n", mode, what, len(after), bd, ad, bu, au, len(changes))
	for _, c := range changes {
		fmt.Fprintf(w, "%s  %s\n", c.ID, strings.Join(c.What, ", "))
		if c.Before != nil {
			fmt.Fprintf(w, "    before: %s\n", line(*c.Before))
		}
		if c.After != nil {
			fmt.Fprintf(w, "    after:  %s\n", line(*c.After))
		}
	}
}

func line(it ledger.ItemOut) string {
	d := "not delivered"
	if it.Delivered {
		d = "delivered"
		if it.DeliveredAt != nil {
			d += " " + it.DeliveredAt.UTC().Format(time.RFC3339)
		}
	}
	u := ""
	if it.Unread {
		u = ", unread"
	}
	return fmt.Sprintf("%s%s, %s (%s); %s", it.Status, u, d, it.Why, it.Reason)
}

// host answers the replayed routes' requests; nothing writes.
type host struct{}

func (host) DB() eventlog.DB { return nil }
func (host) Writer(*http.Request) (actor.Writer, error) {
	return actor.Writer{}, errors.New("ledgerdiff serves reads only")
}
func (host) Decode(w http.ResponseWriter, _ *http.Request, _ any) bool {
	http.Error(w, "ledgerdiff serves reads only", http.StatusMethodNotAllowed)
	return false
}
func (host) JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func (h host) Fail(w http.ResponseWriter, err error) {
	h.JSON(w, http.StatusInternalServerError, map[string]string{"error": "internal", "message": err.Error()})
}

func serveSnapshot(addr string, s ledger.Snapshot, o ledger.ReplayOptions) error {
	rt, err := ledger.ReplayRoutes(s, o, host{})
	if err != nil {
		return err
	}
	r := chi.NewRouter()
	r.Get("/api/v1/agentrt/ledger/lines", rt.HandleLines)
	r.Get("/api/v1/agentrt/ledger/lines/{line}", rt.HandleLine)
	log.Printf("ledgerdiff: serving the ledger from the snapshot taken %s on http://%s", s.TakenAt.Format(time.RFC3339), addr)
	return http.ListenAndServe(addr, r)
}
