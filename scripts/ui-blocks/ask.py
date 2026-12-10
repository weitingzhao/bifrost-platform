#!/usr/bin/env python3
"""A question and the seat it is asked of, as the lobby's address: whose (a domain) and what (a class).

What comes from the words: classes[].heard and domains[].heard in console/ui-blocks.json. Whose is the domain the words
name, else the seat's own (domains[].seats), a temporary seat's its inviter's; a seat whose page is the whole lobby
(whole[]), or none given, opens all of them, and one no domain holds opens its Board. The platform says a seat's page the
same way on its card (api/internal/catalog blocks.go PageOf). Nothing here names a domain, a class or a seat.

    ask.py --seat 3-4-verify-release-ci 'Compute 怎么样'     ->  #brief?preset=compute&line=6-compute&lead=health
    ask.py --orphans                                        ->  seats of the roster (stdin, one a line) with no domain
    ask.py --unclassed                                      ->  blocks of no class, and why
"""
import argparse
import json
import pathlib
import re
import sys

REGISTRY = pathlib.Path(__file__).resolve().parents[2] / 'console' / 'ui-blocks.json'


def registry(path=REGISTRY):
    return json.loads(pathlib.Path(path).read_text(encoding='utf-8'))


def hits(entries, text):
    """The entries whose words are in the text, in the order the text says them: where two overlap, the longer stands."""
    found = sorted(((m.start(), m.start() - m.end(), m.end(), e) for e in entries for w in e.get('heard', ())
                    for m in re.finditer(w, text, re.I)), key=lambda x: x[:3])
    out, end, last = [], -1, None
    for start, _, stop, e in found:
        if start < end:
            # The same one said on: 的进展 runs into 进展怎么样, so the 怎么样 in it is no question of another.
            if e is last:
                end = max(end, stop)
            continue
        end, last = stop, e
        if e not in out:
            out.append(e)
    return out


def classes_in(reg, text):
    return [c['id'] for c in hits(reg['classes'], text)]


def domain_in(reg, text):
    d = hits(reg['domains'], text)
    return d[0] if d else None


def domain_of(reg, seat):
    for d in reg['domains']:
        for s in d['seats']:
            if s == seat or (s.endswith('*') and seat.startswith(s[:-1])):
                return d
    return None


def address(reg, dom=None, cls=None):
    """The lobby at a domain and a class; what is None is all (console scope.ts scopeAddress)."""
    parts = []
    preset = next((p for p in reg['presets'] if dom and p['id'] == dom.get('preset')), None)
    if preset:
        parts.append('preset=' + preset['id'])
        line = re.search(r'[?&]line=([^&<]+)(?:&|$)', preset['url'])
        if line:
            parts.append('line=' + line.group(1))
    if cls:
        parts.append('lead=' + cls)
    if dom and not preset:
        parts.append('at=' + dom['id'])
    return '#brief' + ('?' + '&'.join(parts) if parts else '')


def ask(reg, text, seat='', invited_by=''):
    """(address, domain, class) the words open, class None when no class hears them."""
    cls = (classes_in(reg, text) or [None])[0]
    dom = domain_in(reg, text) or domain_of(reg, seat) or domain_of(reg, invited_by)
    if not dom and seat and not {seat, invited_by} & set(reg.get('whole', ())):
        return '#brief?preset=plan&line=' + seat, None, cls
    return address(reg, dom, cls), dom['id'] if dom else None, cls


def unclassed(reg):
    """Each block no class holds, and why; one that says no reason is owed one."""
    return [f"{b['id']}: {b.get('no_widget') or b.get('no_summary') or 'no reason said'}" for b in reg['blocks'] if not b.get('class')]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--seat', default='')
    p.add_argument('--invited-by', default='')
    p.add_argument('--orphans', action='store_true')
    p.add_argument('--unclassed', action='store_true')
    p.add_argument('text', nargs='?', default='')
    a = p.parse_args()
    reg = registry()
    if a.orphans:
        print('\n'.join(s for s in (x.strip() for x in sys.stdin) if s and s not in reg.get('whole', ()) and not domain_of(reg, s)))
    elif a.unclassed:
        print('\n'.join(unclassed(reg)))
    else:
        print(ask(reg, a.text, a.seat, a.invited_by)[0])


if __name__ == '__main__':
    main()
