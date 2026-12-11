package ibgateway

import (
	"context"
	"io"
	"regexp"
	"strings"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// Why a slot holds no session. The gateway publishes a slot's state and not
// its last error, which it only logs, so the reason is read from its log: the
// last failed connect of each slot within troubleWindow. A line that recent
// also says the slot is still trying. The line itself is never passed on: it
// carries an address, and TWS's own words may carry an account.
const (
	troubleWindow = 10 * time.Minute
	troubleTTL    = time.Minute
	troubleLines  = int64(2000)
	troubleRead   = 3 * time.Second
)

var (
	connectFailed = regexp.MustCompile(`Connect failed slot=([a-z0-9_-]+) cid=\d+: ?(.*)$`)
	errnoWord     = regexp.MustCompile(`\[Errno (\d+)\]`)
	errnoSays     = map[string]string{
		"110": "its host does not answer",
		"111": "its host refuses the connection, TWS is not listening",
		"113": "no route to its host",
	}
)

type troubleCache struct {
	mu  sync.Mutex
	at  time.Time
	why map[string]string
}

// connectTrouble is the last failed connect of each slot named in a log.
func connectTrouble(log string) map[string]string {
	out := map[string]string{}
	for _, line := range strings.Split(log, "\n") {
		m := connectFailed.FindStringSubmatch(strings.TrimRight(line, "\r"))
		if m == nil {
			continue
		}
		why := "the gateway's log says why"
		if e := errnoWord.FindStringSubmatch(m[2]); e != nil {
			why = "errno " + e[1]
			if says := errnoSays[e[1]]; says != "" {
				why = says + " (errno " + e[1] + ")"
			}
		}
		out[m[1]] = "still trying to connect: " + why
	}
	return out
}

// explainSlots gives each slot that is not connected the reason in the
// gateway's log. A log that cannot be read leaves the slots as they are.
func (s *Service) explainSlots(ctx context.Context, slots []SlotStatus) {
	down := false
	for _, sl := range slots {
		down = down || !sl.Connected
	}
	if !down || s.cluster == nil {
		return
	}
	why := s.troubleOf(ctx)
	for i := range slots {
		if w := why[slots[i].Slot]; w != "" && !slots[i].Connected && slots[i].Detail == "" {
			slots[i].Detail = w
		}
	}
}

func (s *Service) troubleOf(ctx context.Context) map[string]string {
	s.trouble.mu.Lock()
	defer s.trouble.mu.Unlock()
	if !s.trouble.at.IsZero() && time.Since(s.trouble.at) < troubleTTL {
		return s.trouble.why
	}
	ctx, cancel := context.WithTimeout(ctx, troubleRead)
	defer cancel()
	s.trouble.why, s.trouble.at = s.readTrouble(ctx), time.Now()
	return s.trouble.why
}

func (s *Service) readTrouble(ctx context.Context) map[string]string {
	clientset, _, err := s.cluster.KubernetesClient()
	if err != nil {
		return nil
	}
	pods, err := clientset.CoreV1().Pods(dataNamespace).List(ctx, metav1.ListOptions{LabelSelector: "app.kubernetes.io/name=" + gatewayDeployName})
	if err != nil {
		return nil
	}
	out := map[string]string{}
	for _, p := range pods.Items {
		if p.Status.Phase != corev1.PodRunning {
			continue
		}
		lines, since := troubleLines, int64(troubleWindow.Seconds())
		stream, err := clientset.CoreV1().Pods(dataNamespace).GetLogs(p.Name, &corev1.PodLogOptions{Container: gatewayDeployName, TailLines: &lines, SinceSeconds: &since}).Stream(ctx)
		if err != nil {
			continue
		}
		data, err := io.ReadAll(io.LimitReader(stream, 4<<20))
		_ = stream.Close()
		if err != nil {
			continue
		}
		for slot, w := range connectTrouble(string(data)) {
			out[slot] = w
		}
	}
	return out
}
