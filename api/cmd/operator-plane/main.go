// Command operator-plane serves the out-of-band operator plane (L-1).
//
// It is the same routes platform-api serves under /api/v1, built from the same
// packages, in a process that needs no cluster: no kubeconfig, no client-go, no
// internal/cluster. That is what lets it run beside the remediation runners on
// the Mac minis, where a bad platform-api release — or a dead cluster — cannot
// take away the surface you would use to repair either.
//
// It can own the patrol autopilot loop, but does not by default: platform-workers
// already runs one per environment, and exactly one process may. Set
// OPERATOR_PLANE_AUTOPILOT=on here only together with PLATFORM_ROLE=api on the
// platform-workers that currently runs it.
package main

import (
	"context"
	"encoding/json"
	"log"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/joho/godotenv"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/alertrelay"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/hostupdate"
	"github.com/weitingzhao/bifrost-platform/api/internal/operatorplane"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// version is the git SHA injected at build (-X main.version). Dev builds say "dev".
var version = "dev"

// 8783 is the operator plane. The remediation runner and Hermes gateway are retired.
const defaultListen = ":8783"

func main() {
	loadDotEnv()

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("config: %v", err)
	}

	auth, err := actuation.LoadAuth(cfg.PlatformAuthPath)
	if err != nil {
		// Same posture as platform-api: an unreadable auth file leaves an empty
		// service, which denies operator routes rather than opening them.
		auth = &actuation.AuthService{}
		slog.Warn("operator plane auth not loaded, operator routes will deny", "err", err)
	}

	plane, err := operatorplane.New(operatorplane.Deps{
		Auth:      auth,
		Audit:     actuation.NewAuditLog(""),
		ConfigDir: cfg.ConfigDir(),
	})
	if err != nil {
		log.Fatalf("operator plane: %v", err)
	}

	autopilot := os.Getenv("OPERATOR_PLANE_AUTOPILOT") == "on"

	// Alert relay (TD-209): pages the Owner through ntfy from outside the
	// cluster. On for exactly one Mini (ALERT_RELAY=on): Alertmanager sends
	// its Watchdog only there, so a second relay would page "heartbeat missing"
	// forever.
	var relay *alertrelay.Relay
	if rc := alertrelay.ConfigFromEnv(); rc.Enabled {
		if p := rc.Problem(); p != "" {
			slog.Error("alert relay not started", "err", p)
		} else {
			relay = alertrelay.New(rc)
			relay.Start(context.Background())
			slog.Info("alert relay on", "ntfy", rc.NtfyURL, "heartbeat_max", rc.HeartbeatMax)
		}
	}

	// Self-update (bus/hostdeploy, internal/hostupdate): the plane pulls the
	// version an approved card desires for this host. Off without a host id,
	// a viewer token or a pinned build key.
	var update func() hostupdate.Status
	if uc, ok, why := hostupdate.ConfigFromEnv(version); ok {
		u := hostupdate.New(uc)
		u.Boot()
		u.Start(context.Background())
		update = u.Status
		slog.Info("self-update on", "host", uc.Host, "platform", uc.Platform)
	} else {
		update = func() hostupdate.Status { return hostupdate.Off(why) }
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":           "ok",
			"service":          "bifrost-operator-plane",
			"version":          version,
			"autopilot":        autopilot,
			"alert_relay":      relay != nil,
			"contained_panics": safego.Contained(),
			"update":           update(),
		})
	})
	r.Route("/api/v1", func(sub chi.Router) {
		plane.Mount(sub)
		if relay != nil {
			relay.Mount(sub)
		}
	})

	if autopilot {
		plane.StartBackground(context.Background())
	}

	listen := os.Getenv("OPERATOR_PLANE_LISTEN")
	if listen == "" {
		listen = defaultListen
	}
	slog.Info("bifrost-operator-plane listening",
		"addr", listen,
		"config", cfg.ConfigPath,
		"autopilot", autopilot,
		"note", "cluster-free by construction — see internal/operatorplane doc")
	if err := http.ListenAndServe(listen, r); err != nil {
		log.Fatalf("operator plane: %v", err)
	}
}

func loadDotEnv() {
	wd, err := os.Getwd()
	if err != nil {
		return
	}
	for _, p := range []string{
		filepath.Join(wd, ".env"),
		filepath.Join(wd, "..", ".env"),
	} {
		if err := godotenv.Load(p); err == nil {
			return
		}
	}
}
