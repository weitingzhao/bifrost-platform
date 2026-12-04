package strictjson

import (
	"errors"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// note is the shape the tests pass through the helpers, as planstore and
// externalwork pass their own.
type note struct {
	Kind string   `json:"kind"`
	N    int      `json:"n"`
	OK   bool     `json:"ok"`
	Tags []string `json:"tags"`
	F    float64  `json:"f"`
	Meta struct {
		Env string `json:"env"`
	} `json:"meta"`
}

// Origin: 2026-12-04, api/internal/agentrt/strictjson had no tests (local
// 4090 trial, 11-station/I43). What it checks first: JSON accepts a canonical
// document whose fields are the fields the struct names — whole or partial,
// spaced or compact, and a bare null — and leaves unlisted fields zero.
func TestJSONAcceptsTheFieldsTheStructNames(t *testing.T) {
	var n note
	if err := JSON([]byte(`{"kind":"k","n":7,"ok":true,"tags":["a","b"],"f":1.5,"meta":{"env":"dev"}}`), &n); err != nil {
		t.Fatal(err)
	}
	if n.Kind != "k" || n.N != 7 || !n.OK || len(n.Tags) != 2 || n.Tags[1] != "b" || n.F != 1.5 || n.Meta.Env != "dev" {
		t.Fatalf("decoded %+v", n)
	}
	var p note
	if err := JSON([]byte("{\n  \"kind\" : \"k2\"\n}\n\n"), &p); err != nil {
		t.Fatal(err)
	}
	if p.Kind != "k2" || p.N != 0 || p.OK || p.Tags != nil {
		t.Fatalf("partial document: %+v", p)
	}
	// null is a JSON document and decodes into the zero value
	var z note
	if err := JSON([]byte("null"), &z); err != nil {
		t.Fatalf("null: %v", err)
	}
}

// Same origin: DisallowUnknownFields is the strict half of JSON — a key the
// struct does not name, at the top or inside a nested object, is an
// ErrInvalid naming that key.
func TestJSONRefusesUnknownFields(t *testing.T) {
	cases := []struct{ doc, want string }{
		{`{"kind":"k","who":"me"}`, `unknown field "who"`},
		{`{"meta":{"env":"dev","sneaky":1}}`, `unknown field "sneaky"`},
	}
	for _, c := range cases {
		var n note
		err := JSON([]byte(c.doc), &n)
		if !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%s: %v, want ErrInvalid", c.doc, err)
		}
		if !strings.Contains(err.Error(), "invalid fields") || !strings.Contains(err.Error(), c.want) {
			t.Fatalf("%s: %q, want invalid fields with %s", c.doc, err, c.want)
		}
	}
}

// Same origin: encoding/json's Decode ignores whatever follows a value, so
// the canon pass is what refuses a second document or junk after the first.
func TestJSONRefusesTrailingData(t *testing.T) {
	for _, doc := range []string{
		`{}{}`,
		`{"kind":"k"}{"kind":"k"}`,
		`1 2`,
		`{} x`,
		`{"kind":"k"}]`,
	} {
		var n note
		err := JSON([]byte(doc), &n)
		if !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%s: %v, want ErrInvalid", doc, err)
		}
		if !strings.Contains(err.Error(), "invalid JSON") || !strings.Contains(err.Error(), "trailing data") {
			t.Fatalf("%s: %q, want an invalid JSON trailing data error", doc, err)
		}
	}
}

// Same origin: canon.Parse refuses a duplicate object key even when the two
// entries agree, at any depth, and only the ErrInvalid identity survives the
// wrapping — the canon sentinel's words remain, errors.Is on it does not.
func TestJSONRefusesDuplicateKeys(t *testing.T) {
	cases := []struct{ doc, key string }{
		{`{"kind":"a","kind":"b"}`, "kind"},
		{`{"n":1,"n":1}`, "n"},
		{`{"meta":{"env":"a","env":"b"}}`, "env"},
		{`{"tags":["a"],"tags":[]}`, "tags"},
	}
	for _, c := range cases {
		var n note
		err := JSON([]byte(c.doc), &n)
		if !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%s: %v, want ErrInvalid", c.doc, err)
		}
		if !strings.Contains(err.Error(), "invalid JSON") ||
			!strings.Contains(err.Error(), "duplicate object key") ||
			!strings.Contains(err.Error(), `"`+c.key+`"`) {
			t.Fatalf("%s: %q, want a duplicate key error naming %s", c.doc, err, c.key)
		}
		if errors.Is(err, canon.ErrDuplicate) {
			t.Fatalf("%s: %v still wraps canon.ErrDuplicate; eventlog.Invalid keeps only its words", c.doc, err)
		}
	}
}

// Same origin: bytes that are not one JSON document — empty, truncated,
// nonsense, or not valid UTF-8 — are an ErrInvalid from the canon pass,
// before any struct sees them.
func TestJSONRefusesBytesThatAreNotJSON(t *testing.T) {
	for _, doc := range []string{
		``,
		`nope`,
		`{"kind":`,
		`{"kind":"k",,}`,
		`NaN`,
	} {
		var n note
		err := JSON([]byte(doc), &n)
		if !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%q: %v, want ErrInvalid", doc, err)
		}
		if !strings.Contains(err.Error(), "invalid JSON") {
			t.Fatalf("%q: %q, want an invalid JSON error", doc, err)
		}
	}
	var n note
	bad := append([]byte(`{"kind":"x`), 0xff, '"', '}')
	if err := JSON(bad, &n); !errors.Is(err, eventlog.ErrInvalid) || !strings.Contains(err.Error(), "not valid UTF-8") {
		t.Fatalf("invalid UTF-8: %v", err)
	}
}

// Same origin: a value a field cannot hold — a float in an int field, even
// 1e2 which canon.Parse alone would keep whole, an object where an array
// belongs, an integer past int64, a top-level scalar — is an invalid fields
// ErrInvalid, not a partial decode.
func TestJSONRefusesValuesTheFieldsCannotHold(t *testing.T) {
	for _, doc := range []string{
		`{"n":"seven"}`,
		`{"n":1.5}`,
		`{"n":1e2}`,
		`{"n":99999999999999999999}`,
		`{"tags":{}}`,
		`"hello"`,
	} {
		var n note
		err := JSON([]byte(doc), &n)
		if !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%s: %v, want ErrInvalid", doc, err)
		}
		if !strings.Contains(err.Error(), "invalid fields") || !strings.Contains(err.Error(), "cannot unmarshal") {
			t.Fatalf("%s: %q, want an invalid fields cannot unmarshal error", doc, err)
		}
	}
}

// Same origin: Value marshals first and then applies the same strict half —
// an unmarshable argument, by contrast, comes back as the bare marshal
// error, never an ErrInvalid.
func TestValueReadsADecodedDocumentTheSameWay(t *testing.T) {
	var n note
	if err := Value(map[string]any{"kind": "k", "n": int64(7), "tags": []any{"a"}}, &n); err != nil {
		t.Fatal(err)
	}
	if n.Kind != "k" || n.N != 7 || len(n.Tags) != 1 || n.Tags[0] != "a" {
		t.Fatalf("decoded %+v", n)
	}
	if err := Value(map[string]any{"kind": "k", "who": "me"}, &n); !errors.Is(err, eventlog.ErrInvalid) ||
		!strings.Contains(err.Error(), `unknown field "who"`) {
		t.Fatalf("extra key: %v", err)
	}
	if err := Value(map[string]any{"n": 1.5}, &n); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("a float into an int field: %v", err)
	}
	if err := Value(nil, &n); err != nil {
		t.Fatalf("nil marshals to null and decodes: %v", err)
	}
	if err := Value(make(chan int), &n); err == nil || errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("an unmarshable value: %v, want the bare marshal error", err)
	}
}

// SHAPattern matches exactly 40 or exactly 64 lowercase hex characters — a
// Git commit or a SHA-256 — and nothing else.
func TestSHAPatternTakesOnlyFortyOrSixtyLowercaseHex(t *testing.T) {
	cases := []struct {
		sum  string
		want bool
	}{
		{strings.Repeat("0", 40), true},
		{"e3b0c44298fc1c149afbf4c8996fb92427ae41e4", true},
		{strings.Repeat("a", 64), true},
		{strings.Repeat("0", 39) + "a" + strings.Repeat("0", 24), true}, // 40+24 is 64
		{strings.Repeat("f", 63), false},
		{strings.Repeat("0", 41), false},
		{strings.Repeat("0", 65), false},
		{strings.Repeat("A", 40), false},
		{strings.Repeat("a", 39) + "g", false},
		{"", false},
		{strings.Repeat("0", 40) + "\n", false}, // $ is the end of the text
		{"sha256:" + strings.Repeat("0", 64), false},
	}
	for _, c := range cases {
		if got := SHAPattern.MatchString(c.sum); got != c.want {
			t.Errorf("%q: MatchString = %v, want %v", c.sum, got, c.want)
		}
	}
}
