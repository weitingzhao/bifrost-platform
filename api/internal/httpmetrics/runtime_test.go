package httpmetrics

import (
	"runtime"
	"strings"
	"testing"
)

// 事故 2026-12-03: the process exported no Go memory series, so a three-day
// heap rise to the OOM limit could not be placed.
func TestWriteRuntimeExportsHeapAndLimit(t *testing.T) {
	var b strings.Builder
	WriteRuntime(&b)
	for _, want := range []string{"go_memory_heap_objects_bytes ", "go_memory_limit_bytes ", "go_gc_cycles_total ", "go_goroutines ", "# TYPE go_gc_cycles_total counter"} {
		if !strings.Contains(b.String(), want) {
			t.Fatalf("missing %q in\n%s", want, b.String())
		}
	}
}

var heapTopSink [][]byte

// Same incident: the log line must charge a held allocation to this module's
// function that made it, not to the runtime.
func TestHeapTopChargesTheModuleFunction(t *testing.T) {
	old := runtime.MemProfileRate
	runtime.MemProfileRate = 1
	defer func() { runtime.MemProfileRate = old }()
	holdHeapForTest()
	runtime.GC()
	runtime.GC()
	top := HeapTop(50)
	for _, h := range top {
		if strings.HasSuffix(h.Func, "httpmetrics.holdHeapForTest") && h.Bytes >= 4<<20 {
			if line := formatHeapTop(top); !strings.Contains(line, "holdHeapForTest=") {
				t.Fatalf("log line lacks holder: %s", line)
			}
			return
		}
	}
	t.Fatalf("holdHeapForTest not among holders: %+v", top)
}

//go:noinline
func holdHeapForTest() {
	for i := 0; i < 8; i++ {
		heapTopSink = append(heapTopSink, make([]byte, 1<<20))
	}
}
