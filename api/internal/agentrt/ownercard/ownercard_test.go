package ownercard

import (
	"context"
	"errors"
	"testing"
	"time"
)

// Origin: 2026-12-04, api/internal/agentrt/ownercard had no tests
// (local 4090 trial, 11-station/I43). The package is types, constants and
// sentinel errors only, so these tests pin the contract every importer
// relies on: constant values, distinct sentinels through wrapping, and the
// Ask/Withdraw ports' error paths (asked, gone, expired).

// The plan-change card's option labels and the answer keys the question
// store gives them in order stay exactly as the Owner reads them.
func TestPlanChangeCardConstants(t *testing.T) {
	if CardApply != "Apply the change" || CardRefuse != "Do not apply it" {
		t.Fatalf("option labels: %q / %q", CardApply, CardRefuse)
	}
	if CardApplyKey != "a" || CardRefuseKey != "b" {
		t.Fatalf("answer keys: %q / %q", CardApplyKey, CardRefuseKey)
	}
	if CardApply == CardRefuse || CardApplyKey == CardRefuseKey {
		t.Fatal("apply and refuse must be distinguishable")
	}
}

// ErrAsked and ErrQuestionGone are distinct sentinels: an asker that
// branches on one must not read the other, and both survive wrapping.
func TestSentinelErrorsAreDistinctAndFindable(t *testing.T) {
	if ErrAsked == nil || ErrQuestionGone == nil {
		t.Fatal("sentinel errors are nil")
	}
	if errors.Is(ErrAsked, ErrQuestionGone) || errors.Is(ErrQuestionGone, ErrAsked) {
		t.Fatal("the two sentinels match each other")
	}
	if ErrAsked.Error() == ErrQuestionGone.Error() {
		t.Fatalf("identical messages: %q", ErrAsked.Error())
	}
	wrapped := errors.Join(errors.New("bridge: ask failed"), ErrAsked)
	if !errors.Is(wrapped, ErrAsked) {
		t.Fatal("ErrAsked not found through wrapping")
	}
	if errors.Is(wrapped, ErrQuestionGone) {
		t.Fatal("wrapped ErrAsked matches ErrQuestionGone")
	}
}

// A Card built by a plan change carries only key/title/body plus the two
// standard options; the planner and blocked-task fields stay zero, and
// SameByKey / ByRule default to off.
func TestCardFieldsAndZeroDefaults(t *testing.T) {
	var zero Card
	if zero.Key != "" || zero.Options != nil || zero.Recommended != 0 ||
		zero.SameByKey || zero.ByRule || zero.WorkID != "" {
		t.Fatalf("zero Card: %+v", zero)
	}
	plan := Card{
		Key:     "plan-7-r2",
		Title:   "Shift the milestone",
		Body:    "Move the cut two days earlier.",
		Options: []string{CardApply, CardRefuse},
	}
	if plan.Options[0] != CardApply || plan.Options[1] != CardRefuse {
		t.Fatalf("plan-change options: %q", plan.Options)
	}
	if plan.Recommended != 0 || plan.Meanwhile != "" || plan.Urgency != "" {
		t.Fatalf("a plan change must not set planner fields: %+v", plan)
	}
	blocker := Card{
		Options:        []string{"Retry the push", "Skip the stage"},
		Recommended:    1,
		RecommendedWhy: "the push gateway recovered",
		Meanwhile:      "the task waits",
		OwnerDuty:      "unblock",
		TaskID:         "task-9",
		Urgency:        "soon",
		WorkID:         "BI-12",
		Link:           "https://example.invalid/bi-12",
		LinkText:       "BI-12",
	}
	if blocker.Recommended != 1 || blocker.TaskID != "task-9" || blocker.WorkID != "BI-12" {
		t.Fatalf("blocked-task card: %+v", blocker)
	}
	if blocker.Link != "https://example.invalid/bi-12" || blocker.LinkText != "BI-12" {
		t.Fatalf("issue link: %+v", blocker)
	}
	retry := Card{Key: "plan-7-r2", SameByKey: true, ByRule: true}
	if !retry.SameByKey || !retry.ByRule {
		t.Fatalf("retry/rule flags do not stick: %+v", retry)
	}
}

// The store's RuntimeCard starts unanswered with no rule answer; a card a
// rule answered keeps the rule name and the option key it took, and its
// option keys are only what the store gave out.
func TestRuntimeCardAnsweredByRule(t *testing.T) {
	open := RuntimeCard{
		ID:          "q-1",
		TaskID:      "task-9",
		CreatedAt:   time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC),
		Options:     []string{CardApplyKey, CardRefuseKey},
		Recommended: CardApplyKey,
	}
	if open.Answered || open.By != "" || open.Option != "" {
		t.Fatalf("an open card reads as answered: %+v", open)
	}
	answered := open
	answered.Answered = true
	answered.By = "rule-quiet-retry"
	answered.Option = CardRefuseKey
	if !answered.Answered || answered.By != "rule-quiet-retry" || answered.Option != "b" {
		t.Fatalf("rule answer lost: %+v", answered)
	}
	// A rule under assessment may answer only with a key the store gave out.
	ok := false
	for _, key := range answered.Options {
		if answered.Option == key {
			ok = true
		}
	}
	if !ok {
		t.Fatalf("answer %q is not one of the card's option keys %q", answered.Option, answered.Options)
	}
}

// Ask's error path: the same key retries, a different key under which the
// Owner was already asked comes back as ErrAsked, and the retry's card is
// the one the caller passed.
func TestAskPortReturnsErrAskedWhenAlreadyAsked(t *testing.T) {
	var got []Card
	ask := func(ctx context.Context, card Card) (string, error) {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if card.Key == "" {
			return "", errors.New("store: a plan card needs its key")
		}
		if card.Key != "plan-7-r2" {
			return "", ErrAsked
		}
		got = append(got, card)
		return "q-42", nil
	}

	id, err := ask(context.Background(), Card{Key: "plan-7-r2", Options: []string{CardApply, CardRefuse}})
	if err != nil || id != "q-42" {
		t.Fatalf("first ask: id=%q err=%v", id, err)
	}
	if len(got) != 1 || got[0].Key != "plan-7-r2" {
		t.Fatalf("store received %v", got)
	}
	if _, err := ask(context.Background(), Card{Key: "other-plan"}); !errors.Is(err, ErrAsked) {
		t.Fatalf("already-asked error: %v", err)
	}
	if _, err := ask(context.Background(), Card{}); errors.Is(err, ErrAsked) || err == nil {
		t.Fatalf("keyless card: %v", err)
	}
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := ask(cancelled, Card{Key: "plan-7-r2"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled ctx: %v", err)
	}
}

// Withdraw's contract: a live card withdraws; a card already answered,
// withdrawn or gone (trimmed once expired) is not an error; acknowledging a
// question the store no longer holds reads back ErrQuestionGone.
func TestWithdrawPortToleratesGoneCards(t *testing.T) {
	type row struct {
		card     RuntimeCard
		gone     bool
		withdraw bool
	}
	held := map[string]*row{
		"q-open": {card: RuntimeCard{ID: "q-open"}},
		"q-ans":  {card: RuntimeCard{ID: "q-ans", Answered: true, By: "rule-x", Option: "a"}},
		"q-gone": {gone: true},
		"q-past": {gone: true}, // expired and trimmed: the store trims read and expired ones
	}
	withdraw := func(ctx context.Context, questionID, reason string) error {
		if reason == "" {
			return errors.New("store: a withdrawal needs a reason")
		}
		r, ok := held[questionID]
		if !ok || r.gone || r.card.Answered {
			return nil // answered, withdrawn or gone is not an error
		}
		r.withdraw = true
		return nil
	}
	ackGone := func(ctx context.Context, questionID string) error {
		if r, ok := held[questionID]; !ok || r.gone {
			return ErrQuestionGone
		}
		return nil
	}

	for _, tc := range []struct {
		name string
		id   string
	}{
		{"live", "q-open"},
		{"already answered", "q-ans"},
		{"already gone", "q-gone"},
		{"expired and trimmed", "q-past"},
		{"never existed", "q-missing"},
	} {
		if err := withdraw(context.Background(), tc.id, "plan moved on"); err != nil {
			t.Fatalf("withdraw %s: %v", tc.name, err)
		}
	}
	if !held["q-open"].withdraw {
		t.Fatal("the live card was not withdrawn")
	}
	if held["q-ans"].withdraw {
		t.Fatal("an answered card was touched")
	}
	if err := withdraw(context.Background(), "q-open", ""); err == nil {
		t.Fatal("a reasonless withdrawal was accepted")
	}
	if err := ackGone(context.Background(), "q-past"); !errors.Is(err, ErrQuestionGone) {
		t.Fatalf("ack of an expired question: %v", err)
	}
	if err := ackGone(context.Background(), "q-open"); err != nil {
		t.Fatalf("ack of a live question: %v", err)
	}
}
