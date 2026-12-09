package telemetry

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// inhibitedTimeout bounds the extra read of Alertmanager: the alerts are
// answered without the mark rather than late.
const inhibitedTimeout = 3 * time.Second

// markInhibited marks the firing alerts Alertmanager inhibits. Prometheus
// does not know of inhibition. Alertmanager's copy of an alert carries the
// same labels plus Prometheus's external ones, so an alert is the copy that
// carries all of its labels; it is inhibited only if every such copy is.
func markInhibited(ctx context.Context, amURL string, alerts []AlertEntry) error {
	if amURL == "" {
		return errors.New("alertmanager url not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, inhibitedTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, amURL+"/api/v2/alerts", nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("alertmanager HTTP %d: %s", resp.StatusCode, truncate(string(body), 200))
	}
	var held []struct {
		Labels map[string]string `json:"labels"`
		Status struct {
			InhibitedBy []string `json:"inhibitedBy"`
		} `json:"status"`
	}
	if err := json.Unmarshal(body, &held); err != nil {
		return err
	}
	for i := range alerts {
		a := &alerts[i]
		if a.State != "firing" {
			continue
		}
		copies, inhibited := 0, 0
		for _, h := range held {
			if !carries(h.Labels, a.Labels) {
				continue
			}
			copies++
			if len(h.Status.InhibitedBy) > 0 {
				inhibited++
			}
		}
		a.Inhibited = copies > 0 && copies == inhibited
	}
	return nil
}

func carries(have, want map[string]string) bool {
	for k, v := range want {
		if have[k] != v {
			return false
		}
	}
	return true
}
