package lawapi

import (
	"net/http"
	"strconv"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

type ownerSaidBody struct {
	Messages []lawstore.OwnerSaid `json:"messages"`
}

// ownerSaidRead is a message as GET /owner-said gives it: the record and whether an issue draws on it.
type ownerSaidRead struct {
	lawstore.OwnerSaid
	Routed *bool `json:"routed"`
}

// withRouted marks each message routed when an issue names it as evidence; known=false leaves it null.
func withRouted(msgs []lawstore.OwnerSaid, issues []lawstore.OwnerIssueRead, known bool) []ownerSaidRead {
	cited := map[string]bool{}
	for _, is := range issues {
		for _, id := range is.Evidence {
			cited[id] = true
		}
	}
	out := make([]ownerSaidRead, len(msgs))
	for i, m := range msgs {
		out[i] = ownerSaidRead{OwnerSaid: m}
		if known {
			routed := cited[m.MessageID]
			out[i].Routed = &routed
		}
	}
	return out
}

// HandlePostOwnerSaid is POST /owner-said {messages}: the session hook posts
// the Owner's own messages from a transcript (automatic collection,
// ISSUE-104); each is recorded once by its message_id, so posting the same
// message again changes nothing. Answers {added}.
func (rt Routes) HandlePostOwnerSaid(w http.ResponseWriter, r *http.Request) {
	var b ownerSaidBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	// Recorded as the controller: the hook is the platform's collector, not
	// a thread speaking; where it came from is in each message (transcript,
	// thread, host), and the route takes a reporter's token only.
	added, err := lawstore.RecordOwnerSaid(r.Context(), rt.Host.DB(), "controller", b.Messages)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"added": added})
}

// HandleGetOwnerSaid is GET /owner-said?since=<RFC 3339>&limit=<n>&latest=true:
// what the Owner said from since on (default the last 7 days), oldest first, at
// most limit (default and most 1000), past which it keeps the oldest, or with
// latest=true the newest; each message says routed (an issue names it as evidence); and presence: whether he has gone to sleep
// (lawstore.PresenceOf over the last two days). Read-only.
func (rt Routes) HandleGetOwnerSaid(w http.ResponseWriter, r *http.Request) {
	since := time.Now().Add(-7 * 24 * time.Hour)
	if s := r.URL.Query().Get("since"); s != "" {
		t, err := time.Parse(time.RFC3339, s)
		if err != nil {
			rt.Host.Error(w, http.StatusBadRequest, "invalid", "since is RFC 3339")
			return
		}
		since = t
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	read := lawstore.OwnerSaidSince
	switch r.URL.Query().Get("latest") {
	case "", "false":
	case "true":
		read = lawstore.OwnerSaidLatest
	default:
		rt.Host.Error(w, http.StatusBadRequest, "invalid", "latest is true or false")
		return
	}
	msgs, err := read(r.Context(), rt.Host.DB(), since, limit)
	if err != nil {
		rt.Host.Logf("owner-said: %v", err)
		rt.Host.Error(w, http.StatusServiceUnavailable, "unavailable", "the Owner's words are unavailable")
		return
	}
	if msgs == nil {
		msgs = []lawstore.OwnerSaid{}
	}
	// routed: whether any issue names the message as its evidence, so a reader can count what he said and nothing
	// took up (1-plan/I32). Null when the issue book could not be read: unknown, not "no".
	issues, ierr := lawstore.OwnerIssues(r.Context(), rt.Host.DB())
	if ierr != nil {
		rt.Host.Logf("owner-said routed: %v", ierr)
		issues = nil
	}
	words := withRouted(msgs, issues, ierr == nil)
	// presence reads the last two days whatever since is, so a card's creator can ask it before a card reaches his phone.
	presence, err := lawstore.OwnerPresenceSince(r.Context(), rt.Host.DB(), time.Now().Add(-48*time.Hour))
	if err != nil {
		rt.Host.Logf("owner-said presence: %v", err)
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"since": since.UTC(), "messages": words, "presence": presence})
}
