# Owner review: the rules a screenshot is checked against

The Owner's remarks on Console pages, 2026-11-21 to 2026-12-06, read whole from `owner_said` and folded into the
rules below. Each rule has three parts:

- **Rule**: what the page must do.
- **Source**: the `owner_said` ids it rests on. Read them with `get_owner_said`.
- **Check**: what to look for on a screenshot.

When a round is set, every item in it that has a screen is drawn first as a mockup at 1280, 768 and 390, with the
real ledger numbers, and the mockups go to the Owner as one pack (10-cockpit/I45, A). He says which one is wrong; it is
fixed locally and shown again until it is final. The final mockups are what each line builds its screen from, and the
screen is not taken back to him in that round. Before it goes to PROD, each line compares its real page with the final
mockup and sends screenshots at the three widths with its delivery.

Fixing a display error so the page matches the final mockup does not go to the Owner (I45, C). Check every mockup and
every page against the rules below before anyone sees it, so the same remark never reaches him twice.

Invisible changes (read paths, algorithms, backend, tests) do not wait for the mockups or the Owner (I45, B).

This page adds to `README.md` and does not repeat it: dark only, colour is severity, three acts and the data rules are
there.

## Numbers

**O1. Every number comes from a system reading, and there is only one way of counting it.** The page, the backend and
what an agent says give the same number. Refreshing never moves a number backwards.
- Source: 9e82ff00-0661-4b1c-8cf0-5b9545a8dd20, 15d9a2c8-aa3d-423e-90ca-58a0a07b43e9, d2bfa330-a55b-4f7b-9d80-b667aac1ac21, 8331cf46-2b12-4ff0-8dfa-98f8a2fa6384, f764c5b1-7183-4145-9de7-950fbc40a893
- Check: each number on the page has a source you can follow (a link or a hover). The same count appears with the
  same value everywhere on the page.

**O2. A total is the sum of its parts.** The denominator holds only what is in scope; next and future items are not
counted.
- Source: 7553b84c-a977-456f-915c-fc278cdcb574, f05e5289-bb8b-4d15-b3ab-904d247b5fb3
- Check: add up the G1 and G2 figures and you get the whole-line figure. The text says what is in the denominator.

**O3. A heading never contradicts the counts under it.**
- Source: fc2bf75a-1b40-47b6-b2d0-b648891e959f
- Check: a "closed" or "delivered" heading never sits over "3 of 6" or "blocked".

**O4. Measured and estimated values look different.**
- Source: fb3bc501-be7a-4666-92e1-1d2a32b6e8ed
- Check: an estimate is visibly marked as one.

## State and colour

**O5. Each state has its own colour, and there is a legend.** Hollow, half and exclamation marks, and words such as
"no reading", "met" and "bound", are explained on the page.
- Source: fb3bc501-be7a-4666-92e1-1d2a32b6e8ed, fc2bf75a-1b40-47b6-b2d0-b648891e959f, 8233604e-957b-4ee9-9a4a-e183f1fc68bb, 8f7213c0-8d88-4d0d-8e9c-33afa13ff64f, d8d0c281-4bb1-4035-ac64-b513ac92ccdc
- Check: every mark on the page appears in a legend. Two different states never share a colour.

**O6. A number is never dimmer than body text, even on a grey bar.** This is inferred from the remarks on colour and
emphasis plus the 12-06 delivery-page review; there is no verbatim remark.
- Source: e06e9646-8b1c-450d-8a23-56e517a441da, 56c84f45-135b-4326-91f8-5507b47d4566
- Check: the numbers inside progress bars and segments are as bright as the body text.

**O7. The page shows an agent's real state.** It never says "in progress" while the agent is waiting. Running items
show what the agent is doing now, and idle ones say why they are idle.
- Source: fe978747-1850-4598-9cb0-333a63befc3b, e6a6c21c-d735-41a4-984a-a0e13cdb7284, a55d7b90-ae02-4d03-b9b6-888aac11a848, 10a3541c-b575-418c-aff6-1901b32fc619
- Check: a waiting item reads as waiting, with what it waits on.

## Order and hierarchy

**O8. The page runs top to bottom in the order of the data's hierarchy: root, goal, round, item.** Different levels
are never laid out side by side in one row.
- Source: f971d91d-e806-4ff1-9cab-d4202f7cd62c, 4a195c1c-058e-4e4c-b1b0-a164b9f790eb, 0b0becd8-96d1-476c-9980-447f67589aed, bb1ce2db-1aaa-422f-8d0a-5c0bd39fe0be, d0b7c200-b32c-441a-b21e-9ee59c187962
- Check: G1, R1 and Next never sit in one row of tabs as if they were the same level. A child is drawn inside or
  under its parent.

**O9. A group keeps its structure even with one member.** A group with one round still shows "1 round". When the
dimension changes, the whole page changes with it.
- Source: 2caaa7aa-4f08-4e1b-9ce9-d36b7473ae20, fe96a560-9c20-4f91-ab83-6ccb735b0d64
- Check: no group drops its level because it has one member. There is no mix of two dimensions on one page.

**O10. The default view is the layer in progress, and "how is it going" opens on delivery.** The page never opens on
a scheduled or closed round. The page says what "all" and "next" mean.
- Source: db650eac-819d-4351-968d-039b3218d04b, ab200d6b-166f-4e11-ba13-b499aed167fe, 210fdd44-77d6-425c-987a-bd9f75a1e98f
- Check: the first screen with no URL parameters shows the current round.

**O11. Statuses sort in workflow order, and several sort dimensions can be chosen.**
- Source: 470ab871-96a1-4106-bb30-f33226d4a901, 0a42fe7b-4bc5-43ea-8749-475dd0974e6f
- Check: the order of statuses follows the work (to do, doing, delivered, verified), not the alphabet.

**O12. Only what moves the current task forward is shown, by priority.** The page is denser in the same space but
never messy. There are no empty rows or empty layers.
- Source: 25eed3bb-39eb-4863-9138-2c9088c74f9a, c50f836b-e501-452c-a54a-56a053fe8327, a93b0079-48da-42f4-bd7c-0c65e155eb2f, 7cddb21c-406d-447b-82ec-a1f1d5d9ef7d, c26a5c37-3c34-494e-b297-c324cad5db46
- Check: no whole-width band of notes pushes the content down, and there is no blank layer at the bottom.

## Items, delivery, backlog

**O13. An item leads with its business title, and the id comes second.** Any id shown on the page has its title and
its row on the same page.
- Source: 65c66ecf-27e6-4fba-95c8-cdcbdd79b0ce, 96495416-615b-4666-ac6f-047237360cfc, 57b4d736-cc0f-4b58-b621-1743448bddef
- Check: no bare "I23" appears without its title next to it or on hover.

**O14. Anything not delivered, or moved out of the round, has a visible Backlog place.** Nothing is left an orphan.
- Source: 88a1c155-9cf5-483d-8baf-57d3a4c69ce9
- Check: the item count of the rounds plus the backlog equals the goal's count.

**O15. Deliver and verify are kept apart.** An item that shipped moves from deliver to verify. The deliver summary
carries only a link and a small percentage for verify, and a dividing line separates the two.
- Source: db650eac-819d-4351-968d-039b3218d04b, 769b073f-65eb-4085-845c-263f06864ac1, 83c033e8-8bec-40b6-af99-f8030f7fbc44, 2b65be64-bf99-4342-b052-186d7ddc3de3
- Check: verify rows do not mix into the deliver list.

**O16. A ledger shows what is in progress and what is planned. Finished items are archived.** Each row has a
percentage, done/doing/to do, and a goal. A bar's length equals its percentage.
- Source: a3f12f47-eb3a-4bdd-9de7-20bda4debdd6, 2497aca6-b3e7-4f25-95af-9e136ba49495, a6525a4a-ade9-4370-8176-e06a6c60d23b, 6722c9d1-ddee-4d89-8c57-76b1a76f16a2, 8574f458-a517-4c39-b83d-365371c889a6
- Check: measure a bar on the screenshot. A 40% bar fills 40% of its track.

## Text

**O17. Each section says what it shows.** A block of text says who wrote it, when, and whether it is in newest-first
or oldest-first order. A summary is built from the details' own conclusions, and its words match the counts.
- Source: bc66f9e5-3638-47cd-9c3b-488101ec4fd6, 294041bb-b742-4abe-bcaa-aed492f46d36, 336895a2-e590-49f4-abfe-3f9f20a93128, 8999c2df-7515-45ec-aad1-d15895600a12
- Check: every block has a title that says what it is. A sentence that gives a number matches the number on the page.

**O18. One name per thing, in business words.** A count says its unit; for example, never a bare "+1".
- Source: 2630530f-50d2-4f4f-9dff-7a2f05c49957, 50451cf2-592b-4b05-b370-615c3a88f206, df5f722e-111b-4478-921d-ae995412b4e7
- Check: the same entity is not called by two names, for example a Chinese name in one place and an English one in
  another.

## Layout

**O19. A table head is one line, with even type and spacing, and it stays in place when the page scrolls.**
- Source: 4e6157e0-4795-439f-b1ce-62b317c5d0d9, ef87a17f-cd98-4bb4-826d-1b63dc08fb93, 40c685e6-7994-477e-ba96-3e95a95773fe
- Check: no header cell wraps to a second line at 1280 or at 768.

**O20. The page works at three widths: 1280, 768 and 390.** Nothing scrolls sideways, no label is cut off, and the top
of the screen on a phone is not wasted.
- Source: fad07e13-417a-43ac-92c6-cc5650ef7741, 8573c9bc-4925-4802-9a57-886b4b2ff5c5, e6579f92-bea2-4f2c-a0e7-a4cbee3bed3f, 66a423d4-7ac9-45ad-8e54-60ae52194d08
- Check: at 390 the page is no wider than the screen. Tables become cards where they do not fit. No button is cut off
  at 768.

**O21. Navigation keeps one subject on one page and does not make you switch by URL.** Second-level menus open on
hover. A goal's percentage shows without clicking into it.
- Source: abb9fc97-3d4d-4304-afc4-a2253d2fb6fd, ebe41e86-e182-49b2-a297-cb96e57a080e, f9e46d0b-bcee-4edc-a0fc-009d0cca13e7, 97aefb8b-c47c-41e9-92c5-d4ff43f9e29e
- Check: every goal shows its percentage on the first screen.

**O22. Cards of different kinds can be told apart at a glance, and they can be pinned, grouped and folded.** Finished
items are grouped and sorted by a dimension.
- Source: 1a879fb2-541d-4564-b7ba-a7c81238c843, 53b474ea-11e5-4138-927e-975f1561c072, 8c6d289f-0a97-42ac-bdac-068da9f0ac02
- Check: Plan, Agent and Domain cards are told apart by more than a small icon.

## Look

**O23. One dark Apple-glass system everywhere.** Controls are not fat, corner radii scale with the control, and the
page looks the same in split and unsplit view, on phone and on desktop. It does not look plastic or "AI-made".
- Source: ea517ef6-b034-4981-9887-61960ca160e5, 4b2e45dd-867e-4da0-bedf-f673866fda96, 5502187d-f8f8-4676-848e-da50dcd736c6, bd43f92e-c5a3-406c-ac54-eabd06deab08, bf4c0c82-2424-4291-8b77-5a13c62814a0, 67ac8227-9bf7-478f-aa3a-63680cfe7223
- Check: there is no white surface, and no control is taller than its neighbours. Split view keeps the same
  background.

**O24. Every kind of thing has a visible place in the Console.** This covers letters, MCP versions, agent state,
service use and CI trends.
- Source: 1593b03d-f772-4d8e-af07-c5d4a5a9ace2, 16f09dec-da4e-49dd-9dff-b3dd385477f3, 92cb6169-ab57-40c2-8563-46483b1341cb, 5eb73390-acdd-4c81-9871-c018724ad9a2
- Check: the thing the page is about can be found from the menu.

## State rows (layout rules v0, as I100 applied them)

These are the design team's rules, not the Owner's. They are kept here because they are checked in the same way.

- A failed read is one sentence. The error text appears once: in the verdict line, or on hover.
- When a read fails and there is an earlier answer, the earlier answer stays drawn under the state row, and the row
  says so.
- A failed read is never shown as "no data". Being signed out is not a failure.
- Times are on the operator clock, for example "Dec 6, 20:35 CST", never raw ISO.
