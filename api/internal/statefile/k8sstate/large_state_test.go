package k8sstate

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"
)

// 2026-12-02, TD-602: PROD state documents reached 545KB of a ConfigMap's
// 1MiB with nothing saying so. A document over 512KiB is reported; one under
// it (the control) is not.
func TestALargeStateDocumentIsReported(t *testing.T) {
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	defer slog.SetDefault(old)
	warnIfLarge("small", 1024)
	if buf.Len() != 0 {
		t.Fatalf("a small document was reported: %s", buf.String())
	}
	warnIfLarge("questions", 600<<10)
	if !strings.Contains(buf.String(), "key=questions") {
		t.Fatalf("a 600KiB document was not reported: %q", buf.String())
	}
}
