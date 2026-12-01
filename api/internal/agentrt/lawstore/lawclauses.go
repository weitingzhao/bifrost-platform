package lawstore

import (
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// A law's clauses, cut from its text by the register so that nobody copies
// a clause number (LAW-1 十; the RULE of clause ids). A clause starts at the
// beginning of a line with a Chinese numeral and 、 (一、二、…) or, when a law
// has none of those, with an Arabic numeral and a dot (CORE-1 writes 1.–6.).
// A law with neither is one clause, numbered 0. Items inside a clause (the
// 「1. 2.」 of LAW-1 五) are not cut further: landing points are registered
// per clause.

// LawClause is one clause of a law.
type LawClause struct {
	// ID is <code>.<n>, for example LAW-1.10; the form walls and landing
	// declarations write.
	ID string `json:"id"`
	N  int    `json:"n"`
	// Aliases are the other ways a clause is cited (LAW-1 十, LAW-1 10),
	// so a reader matches any of them against this one id.
	Aliases []string `json:"aliases,omitempty"`
	// Head is the clause's first words, for a reader to see which it is.
	Head string `json:"head"`
	// Exempt marks a clause that needs no landing point (LAW-1 十): every
	// clause of the 道 level, which states beliefs and is not measured.
	Exempt       bool   `json:"exempt,omitempty"`
	ExemptReason string `json:"exempt_reason,omitempty"`
}

var (
	clauseCN = regexp.MustCompile(`(?m)^([一二三四五六七八九十]{1,3})、`)
	clauseN  = regexp.MustCompile(`(?m)^([0-9]{1,2})\.\s`)
)

// cnNumber reads 一 to 九十九.
func cnNumber(s string) int {
	digit := map[rune]int{'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
	r := []rune(s)
	switch {
	case len(r) == 1 && r[0] == '十':
		return 10
	case len(r) == 1:
		return digit[r[0]]
	case len(r) == 2 && r[0] == '十':
		return 10 + digit[r[1]]
	case len(r) == 2 && r[1] == '十':
		return digit[r[0]] * 10
	case len(r) == 3 && r[1] == '十':
		return digit[r[0]]*10 + digit[r[2]]
	}
	return 0
}

// cnNumeral writes 1 to 99 the way the laws do.
func cnNumeral(n int) string {
	d := []string{"", "一", "二", "三", "四", "五", "六", "七", "八", "九"}
	switch {
	case n < 10:
		return d[n]
	case n == 10:
		return "十"
	case n < 20:
		return "十" + d[n-10]
	case n%10 == 0:
		return d[n/10] + "十"
	}
	return d[n/10] + "十" + d[n%10]
}

func clauseHead(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	const max = 40
	if utf8.RuneCountInString(s) > max {
		s = string([]rune(s)[:max]) + "…"
	}
	return s
}

// Clauses cuts a law's text into its clauses.
func Clauses(code, text string) []LawClause {
	if code == "" {
		return nil
	}
	exempt := strings.HasPrefix(code, "DAO-")
	mk := func(n int, body string) LawClause {
		c := LawClause{ID: code + "." + strconv.Itoa(n), N: n, Head: clauseHead(body)}
		if n > 0 {
			c.Aliases = []string{code + " " + cnNumeral(n), code + " " + strconv.Itoa(n)}
		}
		if exempt {
			c.Exempt, c.ExemptReason = true, "道"
		}
		return c
	}
	re, cn := clauseCN, true
	locs := re.FindAllStringSubmatchIndex(text, -1)
	if len(locs) == 0 {
		re, cn = clauseN, false
		locs = re.FindAllStringSubmatchIndex(text, -1)
	}
	if len(locs) == 0 {
		return []LawClause{mk(0, text)}
	}
	var out []LawClause
	for i, l := range locs {
		end := len(text)
		if i+1 < len(locs) {
			end = locs[i+1][0]
		}
		num := text[l[2]:l[3]]
		n := 0
		if cn {
			n = cnNumber(num)
		} else {
			n, _ = strconv.Atoi(num)
		}
		if n == 0 {
			continue
		}
		out = append(out, mk(n, text[l[1]:end]))
	}
	return out
}
