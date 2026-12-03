package httpmetrics

import (
	"context"
	"fmt"
	"log"
	"runtime"
	"runtime/metrics"
	"sort"
	"strings"
	"time"
)

// Go runtime memory on /metrics and the heap's largest holders in the log
// (事故 2026-12-03: PROD platform-api's working set rose from ~300Mi to ~1.4Gi
// between 11-30 and 12-03 and the pod was OOM-killed at 1536Mi; the process
// exported no Go memory series and had no profile, so the growth could not be
// placed). Standard library only, like the rest of /metrics.
//
//	go_memory_heap_objects_bytes   gauge, bytes in live and not-yet-swept heap objects
//	go_memory_heap_unused_bytes    gauge, heap spans held but holding no object
//	go_memory_total_bytes          gauge, all memory the runtime has mapped
//	go_memory_limit_bytes          gauge, GOMEMLIMIT (math.MaxInt64 when unset)
//	go_gc_cycles_total             counter
//	go_goroutines                  gauge
var runtimeSamples = [...]struct{ metric, name, kind, help string }{
	{"/memory/classes/heap/objects:bytes", "go_memory_heap_objects_bytes", "gauge", "Bytes in live and not-yet-swept heap objects."},
	{"/memory/classes/heap/unused:bytes", "go_memory_heap_unused_bytes", "gauge", "Heap span bytes holding no object."},
	{"/memory/classes/total:bytes", "go_memory_total_bytes", "gauge", "All memory mapped by the Go runtime."},
	{"/gc/gomemlimit:bytes", "go_memory_limit_bytes", "gauge", "The GOMEMLIMIT soft limit."},
	{"/gc/cycles/total:gc-cycles", "go_gc_cycles_total", "counter", "Completed GC cycles."},
	{"/sched/goroutines:goroutines", "go_goroutines", "gauge", "Live goroutines."},
}

// WriteRuntime appends the Go runtime families above.
func WriteRuntime(b *strings.Builder) {
	s := make([]metrics.Sample, len(runtimeSamples))
	for i, r := range runtimeSamples {
		s[i].Name = r.metric
	}
	metrics.Read(s)
	for i, r := range runtimeSamples {
		if s[i].Value.Kind() != metrics.KindUint64 {
			continue
		}
		fmt.Fprintf(b, "# HELP %s %s\n# TYPE %s %s\n%s %d\n", r.name, r.help, r.name, r.kind, r.name, s[i].Value.Uint64())
	}
}

// modulePrefix marks this module's frames: a holder is named by the first of
// them on the allocating stack, so a buffer grown in encoding/json is charged
// to the handler that asked for it.
const modulePrefix = "github.com/weitingzhao/bifrost-platform/"

// HeapHolder is one function's share of the sampled in-use heap.
type HeapHolder struct {
	Func  string
	Bytes int64
}

// HeapTop sums the in-use heap profile by the first frame of this module
// (or the leaf frame when none is), largest first, at most n. The profile is
// sampled (runtime.MemProfileRate, 512 KiB by default) and reflects the heap
// as of the last completed GC.
func HeapTop(n int) []HeapHolder {
	var recs []runtime.MemProfileRecord
	k, _ := runtime.MemProfile(nil, false)
	for {
		recs = make([]runtime.MemProfileRecord, k+50)
		var ok bool
		if k, ok = runtime.MemProfile(recs, false); ok {
			recs = recs[:k]
			break
		}
	}
	sums := map[string]int64{}
	for i := range recs {
		inuse := recs[i].InUseBytes()
		if inuse <= 0 {
			continue
		}
		sums[holder(recs[i].Stack())] += inuse
	}
	out := make([]HeapHolder, 0, len(sums))
	for f, b := range sums {
		out = append(out, HeapHolder{f, b})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Bytes != out[j].Bytes {
			return out[i].Bytes > out[j].Bytes
		}
		return out[i].Func < out[j].Func
	})
	if len(out) > n {
		out = out[:n]
	}
	return out
}

func holder(stack []uintptr) string {
	frames := runtime.CallersFrames(stack)
	leaf := ""
	for {
		f, more := frames.Next()
		if leaf == "" {
			leaf = f.Function
		}
		if strings.HasPrefix(f.Function, modulePrefix) {
			return strings.TrimPrefix(f.Function, modulePrefix)
		}
		if !more {
			break
		}
	}
	if leaf == "" {
		return "unknown"
	}
	return leaf
}

// LogHeapTop logs the ten largest holders every interval until ctx ends, one
// line per pass, so the growth can be read from the pod log without a profile
// endpoint.
func LogHeapTop(ctx context.Context, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		log.Print(formatHeapTop(HeapTop(10)))
	}
}

func formatHeapTop(top []HeapHolder) string {
	var b strings.Builder
	b.WriteString("heap top (sampled in-use, MiB):")
	for _, h := range top {
		fmt.Fprintf(&b, " %s=%.1f", h.Func, float64(h.Bytes)/(1<<20))
	}
	return b.String()
}
