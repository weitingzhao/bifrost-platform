package legacyvocab

import (
	"errors"
	"reflect"
	"slices"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/storekit"
)

// legacyTypes copies the attempt, host, budget, pool, capability and CI list
// init declares. init's own list is visible only through the registry, which
// merges types into a set: a deletion there leaves a hole IsEventType alone
// would not show, so the tests walk this copy and the vocabulary test below
// holds it against what init actually added.
var legacyTypes = []string{
	"attempt_leased", "attempt_started", "attempt_progress", "attempt_checkpointed", "attempt_stale",
	"attempt_renewed", "attempt_computed", "attempt_persisted", "attempt_submitted",
	"attempt_lost", "attempt_ended", "attempt_salvaged", "attempt_cancelled",
	"verification_recorded", "owner_wait_opened", "owner_wait_closed", "host_registered", "host_state_changed",
	"host_retired", "capability_scored", "candidate_status_changed",
	"budget_charged", "pool_cooldown_set", "pool_measured", "wait_limit_passed",
	"host_slots_set",
	"ci_reused", "ci_red_classified",
}

// Origin: 2026-12-04, api/internal/agentrt/legacyvocab had no tests (local
// 4090 trial, 11-station/I43): checks that every legacy type is in the closed
// vocabulary, has no body, and so cannot be written.
func TestLegacyTypesAreDeclaredWithoutBodies(t *testing.T) {
	for _, typ := range legacyTypes {
		if !eventlog.IsEventType(typ) {
			t.Errorf("%s is not in the closed vocabulary", typ)
		}
		if spec, ok := eventlog.BodyOf(typ); ok {
			t.Errorf("%s gained a body %v: its writer is gone, the type is read-only", typ, spec)
		}
		if err := eventlog.CheckBody(typ, map[string]any{"text": "x"}); err == nil {
			t.Errorf("%s was writable: a body declared by mistake", typ)
		}
	}
}

// Checks that every dispatch lane type is declared and that only the three
// still-written ones (storekit's missions, migrate's 0010 probe) have a body.
func TestDispatchTypesDeclareOnlyTheThreeWrittenBodies(t *testing.T) {
	for _, typ := range dispatchTypes {
		if !eventlog.IsEventType(typ) {
			t.Errorf("%s is not in the closed vocabulary", typ)
		}
		_, declared := dispatchBodies[typ]
		_, ok := eventlog.BodyOf(typ)
		if ok != declared {
			t.Errorf("%s: BodyOf says %v, the package declares a body %v", typ, ok, declared)
		}
		if declared {
			continue
		}
		if err := eventlog.CheckBody(typ, map[string]any{"title": "x"}); err == nil {
			t.Errorf("%s was writable: the lane ended, no body may be declared", typ)
		}
	}
}

// Checks that init added exactly this package's types to the vocabulary and
// no others: in this test binary only legacyvocab's init and eventlog's own
// (legacy_imported, eventlog/legacy.go) declare any, so the sum pins both
// lists against deletion and against a type slipped in.
func TestVocabularyIsThisPackagesDeclarationOnly(t *testing.T) {
	want := append(append([]string{}, legacyTypes...), dispatchTypes...)
	want = append(want, "legacy_imported")
	slices.Sort(want)
	written := []string{"legacy_imported", "mission_proposed", "mission_state_changed", "task_proposed"}
	slices.Sort(written)
	vocabulary, gotWritten := eventlog.EventTypes()
	if !slices.Equal(vocabulary, want) {
		t.Fatalf("this binary's vocabulary %v is not this package's %v", vocabulary, want)
	}
	if !slices.Equal(gotWritten, written) {
		t.Fatalf("types with a body %v, want %v", gotWritten, written)
	}
}

// Checks that the closed body of each written dispatch type is the declared
// one: its fields, their kinds, and which of them are optional.
func TestBodiesOfTheWrittenTypes(t *testing.T) {
	for _, tc := range []struct {
		typ  string
		want []eventlog.Field
	}{
		{"mission_proposed", []eventlog.Field{
			{Name: "title", Kind: eventlog.Str}, {Name: "token", Kind: eventlog.Str, Optional: true},
		}},
		{"mission_state_changed", []eventlog.Field{
			{Name: "from", Kind: eventlog.Str}, {Name: "to", Kind: eventlog.Str},
			{Name: "reason", Kind: eventlog.Str, Optional: true}, {Name: "question_id", Kind: eventlog.ID, Optional: true},
			{Name: "answer", Kind: eventlog.Str, Optional: true},
		}},
		{"task_proposed", []eventlog.Field{
			{Name: "wave", Kind: eventlog.Str, Optional: true}, {Name: "urgent", Kind: eventlog.Bool, Optional: true},
			{Name: "title", Kind: eventlog.Str}, {Name: "role", Kind: eventlog.Str},
			{Name: "off_plan_reason", Kind: eventlog.Str, Optional: true}, {Name: "core", Kind: eventlog.Bool, Optional: true},
			{Name: "needs", Kind: eventlog.IDs, Optional: true}, {Name: "repo", Kind: eventlog.Str, Optional: true},
			{Name: "base_commit", Kind: eventlog.Str, Optional: true}, {Name: "token", Kind: eventlog.Str, Optional: true},
			{Name: "executor_pin", Kind: eventlog.Str, Optional: true}, {Name: "via_session", Kind: eventlog.Any, Optional: true},
			{Name: "providers", Kind: eventlog.IDs, Optional: true}, {Name: "pin_reason", Kind: eventlog.Str, Optional: true},
		}},
	} {
		spec, ok := eventlog.BodyOf(tc.typ)
		if !ok {
			t.Errorf("%s has no declared body", tc.typ)
			continue
		}
		if !reflect.DeepEqual(spec, tc.want) {
			t.Errorf("%s body is\n%v\nwant\n%v", tc.typ, spec, tc.want)
		}
	}
}

// Checks that CheckBody holds the three written types to their closed bodies:
// accepted when complete and well-kinded, refused when a field is missing,
// of the wrong kind or outside the body, ErrInvalid for a value the field's
// check does not list.
func TestCheckBodyHoldsTheDispatchBodiesClosed(t *testing.T) {
	for _, tc := range []struct {
		name   string
		typ    string
		body   map[string]any
		refuse string // "" accepts, "refuse" wants any error, "invalid" wants an ErrInvalid
	}{
		{"mission title", "mission_proposed", map[string]any{"title": "a goal"}, ""},
		{"mission token optional", "mission_proposed", map[string]any{"title": "a goal", "token": "t_1"}, ""},
		{"mission needs a title", "mission_proposed", map[string]any{"token": "t_1"}, "refuse"},
		{"mission token is a string", "mission_proposed", map[string]any{"title": "a goal", "token": 7}, "refuse"},
		{"mission body closed", "mission_proposed", map[string]any{"title": "a goal", "goal": "x"}, "refuse"},
		{"state move of the table", "mission_state_changed", map[string]any{"from": "proposed", "to": "awaiting_owner"}, ""},
		{"state optional fields", "mission_state_changed",
			map[string]any{"from": "active", "to": "stopped", "reason": "stopped by the owner", "question_id": "q_1", "answer": "yes"}, ""},
		{"state needs to", "mission_state_changed", map[string]any{"from": "proposed"}, "refuse"},
		{"state question id is an id", "mission_state_changed", map[string]any{"from": "proposed", "to": "active", "question_id": 9}, "refuse"},
		{"state from checked", "mission_state_changed", map[string]any{"from": "closed", "to": "active"}, "invalid"},
		{"state to checked", "mission_state_changed", map[string]any{"from": "proposed", "to": "completed"}, "invalid"},
		{"task title and role", "task_proposed", map[string]any{"title": "do it", "role": "implement"}, ""},
		{"task full optional body", "task_proposed", map[string]any{"title": "do it", "role": "implement", "wave": "w1",
			"urgent": true, "core": false, "needs": []string{"t_1", "t_2"}, "repo": "bifrost-platform",
			"base_commit": "abc123", "token": "t_9", "executor_pin": "external:coordinator",
			"via_session": map[string]any{"session": "s_1"}, "providers": []string{"prov"}, "pin_reason": "the only pin"}, ""},
		{"task needs a title", "task_proposed", map[string]any{"role": "implement"}, "refuse"},
		{"task role checked", "task_proposed", map[string]any{"title": "do it", "role": "coordinator"}, "invalid"},
		{"task pin checked", "task_proposed", map[string]any{"title": "do it", "role": "other", "executor_pin": "external:worker"}, "invalid"},
		{"task needs is not empty", "task_proposed", map[string]any{"title": "do it", "role": "verify", "needs": []string{}}, "refuse"},
		{"task body closed", "task_proposed", map[string]any{"title": "do it", "role": "verify", "agent": "claude"}, "refuse"},
	} {
		err := eventlog.CheckBody(tc.typ, tc.body)
		switch tc.refuse {
		case "":
			if err != nil {
				t.Errorf("%s: refused a good body: %v", tc.name, err)
			}
		case "invalid":
			if !errors.Is(err, eventlog.ErrInvalid) {
				t.Errorf("%s: got %v, want an ErrInvalid", tc.name, err)
			}
		default:
			if err == nil {
				t.Errorf("%s: accepted a body it must refuse", tc.name)
			}
		}
	}
}

// Checks that the from/to value checks accept every state storekit's moves
// table names (the one copy its writes move missions by) and refuse a state
// outside it.
func TestMissionStateValuesCoverStorekitsMoves(t *testing.T) {
	for from, tos := range storekit.MissionMoves() {
		if why := eventlog.BadValue("mission_state_changed", "from", from); why != "" {
			t.Errorf("from %s: %s", from, why)
		}
		for _, to := range tos {
			if why := eventlog.BadValue("mission_state_changed", "to", to); why != "" {
				t.Errorf("to %s: %s", to, why)
			}
		}
	}
	if why := eventlog.BadValue("mission_state_changed", "to", "awaiting_approval"); why == "" {
		t.Error("a state outside storekit's table was allowed")
	}
}

// Checks the task enums: every role and executor pin the package lists passes
// the value check and anything else is refused, and the pins are the one of
// migration 0010's task_executor_pin_check.
func TestTaskRoleAndExecutorPinEnums(t *testing.T) {
	for _, role := range []string{"plan", "implement", "verify", "review", "brief", "other"} {
		if why := eventlog.BadValue("task_proposed", "role", role); why != "" {
			t.Errorf("role %s: %s", role, why)
		}
	}
	if why := eventlog.BadValue("task_proposed", "role", "implementer"); why == "" {
		t.Error("a role outside the enum was allowed")
	}
	if !slices.Equal(executorPins, []string{"external:coordinator"}) {
		t.Errorf("executor pins are %v, want only external:coordinator", executorPins)
	}
	for _, pin := range executorPins {
		if why := eventlog.BadValue("task_proposed", "executor_pin", pin); why != "" {
			t.Errorf("pin %s: %s", pin, why)
		}
	}
	if why := eventlog.BadValue("task_proposed", "executor_pin", "internal:coordinator"); why == "" {
		t.Error("a pin outside the enum was allowed")
	}
}

// Checks statesOf: it names every state a moves table names, keys and
// targets alike, once and in order.
func TestStatesOfNamesEveryStateOnce(t *testing.T) {
	var none map[string][]string
	for _, tc := range []struct {
		name  string
		moves map[string][]string
		want  []string
	}{
		{"empty", none, nil},
		{"a loop", map[string][]string{"a": {"b", "b"}, "b": {"a"}}, []string{"a", "b"}},
		{"a state is its own target", map[string][]string{"a": {"a", "c"}}, []string{"a", "c"}},
		{"missions", storekit.MissionMoves(),
			[]string{"active", "awaiting_owner", "done", "expired", "paused", "proposed", "stopped"}},
	} {
		if got := statesOf(tc.moves); !slices.Equal(got, tc.want) {
			t.Errorf("%s: statesOf gave %v, want %v", tc.name, got, tc.want)
		}
	}
}

// Checks that no vocabulary list repeats an entry: Declare merges the type
// lists into a set, so a repeat would hide there and only show in an enum's
// message; the migrations and the register list each type once, so a repeat
// here is a mistake nothing else would catch.
func TestTheVocabularyListsHoldNoDuplicates(t *testing.T) {
	noRepeat := func(listName string, list []string) {
		seen := map[string]bool{}
		for _, v := range list {
			if seen[v] {
				t.Errorf("%s repeats %s", listName, v)
			}
			seen[v] = true
		}
	}
	noRepeat("legacyTypes (the copy)", legacyTypes)
	noRepeat("dispatchTypes", dispatchTypes)
	noRepeat("executorPins", executorPins)
	for typ, spec := range dispatchBodies {
		var names []string
		for _, f := range spec {
			names = append(names, f.Name)
		}
		noRepeat("the body of "+typ, names)
	}
	// The two type lists are disjoint, and a type with a body is in the list
	// that declares it: Declare would add the body's type anyway, but the
	// list is what the register of the lane reads.
	for _, typ := range dispatchTypes {
		if slices.Contains(legacyTypes, typ) {
			t.Errorf("%s is listed as legacy and as dispatch", typ)
		}
	}
	for typ := range dispatchBodies {
		if !slices.Contains(dispatchTypes, typ) {
			t.Errorf("%s has a body but is not listed in dispatchTypes", typ)
		}
	}
}
