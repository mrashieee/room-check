# Room Check — state machines

Last updated: **2026-12-24**
Scope: `server.mjs`, `state-machines.mjs`, `public/*.js`, persistence and connection handling.
Status: Phase 1 implemented; the server is authoritative, the derived contract is in
`state-machines.mjs`, and the host/projector/controller projections consume it.
No state-machine library was added and the public API remains backward-compatible.

---

## 1. Decision

**Adopted a server-authoritative, explicit statechart contract for the three domain
machines, and kept the UI machines as projections over it. No XState or other
state-machine library was added.**

The domain machines are:

1. **Presentation** — `none → ready → live → closed`, with a `view` substate
   (`slides`, `poll`, `hands`, `survey`).
2. **Interaction** — `none`, `poll_open`, `poll_revealed`, `hands_open`,
   `hands_closed`, `survey_open`, `survey_closed`.
3. **Room/session** — `idle`, `active`, `ended`, derived from the interaction and
   presentation machines plus `sessionClosedAt`.

Tie-break, per-player votes, per-player survey answers and Live Hands are
submachines of those three. Authentication, WebSocket connection, persistence,
upload, update checks and the individual pages are separate local machines.

Why this shape:

- **UX:** one authority decides whether an interaction is open, closed, stale or
  replaceable. Every surface renders the same derived phase instead of each
  re-deriving it from `round.status` and `survey.status`. Illegal combinations
  become unrepresentable instead of merely unlikely.
- **DX:** the transition table lives in one dependency-free module. New actions
  are added as events with guards, not as another `if` branch in four clients.
  Exhaustive transition tests are cheap.
- **AX:** agents can read one machine definition and one projection table instead
  of inferring behavior from ~14,500 lines spread across the server and six
  client scripts. The doc and the module become the contract.

**Do not do a big-bang refactor before the Gate A–C hardware rehearsal.** The
decision is to make the contract explicit and move the highest-risk transitions
first, not to rewrite every renderer at once.

---

## 2. What “implicit state machine” means here

A state machine is implicit when the code encodes states as a combination of:

- string fields (`status`, `mode`, `activeView`),
- nullable objects (`round`, `survey`, `presentation`, `session`),
- timestamps (`sessionClosedAt`, `closedAt`, `startsAt`, `endsAt`),
- booleans (`displayDismissed`, `surveyBusy`, `submitting`, `changingVote`),
- and early returns or `if` chains in event handlers,

without one table of legal states, events, guards and effects.

Room Check has many of these. Most are small and healthy. The risk is
concentrated in the three domain machines and in the duplicated transition logic
on the host, projector, controller and audience surfaces.

---

## 3. Machine catalog

### 3.1 Server domain machines

| Machine | States | Events | Where it lives | Current representation |
| --- | --- | --- | --- | --- |
| Presentation | `none`, `ready`, `live`, `closed`; `live` has `view: slides/poll/hands/survey`; deck kind is `images` or `rich` | create, upload image/PDF/static import, rich import, delete, discard, start, reopen, close, control, rich sync, rotate token | `createPresentation`, `addPresentationSlide`, `convertOfficePresentation`, `importRichPresentation`, `deletePresentationSlide`, `startPresentation`, `controlPresentation`, `syncRichPresentation`, `discardPresentationDeck`, `endPresentationInteraction` | `state.presentation.status` + `activeView` + `kind` + nullable `state.presentation` (/present renders `/api/presentation/rich/:id` in a sandboxed iframe; controller syncs index/step/actions/notes via `POST /api/presentation/rich/sync`; `controlPresentation("activate")` queues current-slide link/media/trigger actions) |
| Interaction (poll) | `none`, `open`, `revealed` | open, reveal by host, reveal by timer, reset, replace | `openRound`, `revealRound`, `armRevealTimer`, `startPresentationInteraction`, `resetRound` | `state.round.status` |
| Interaction (hands) | `none`, `open`, `closed` | open, close by host, reset | `createRound`, `/api/host/hands/close`, `/api/presentation/interaction/close-hands` | `state.round.status` |
| Interaction (survey) | `none`, `open`, `closed` | start, close by host, close by timer, reset | `startSurvey`, `closeSurvey`, `armSurveyTimer`, `endSession`, `resetRound` | `state.survey.status` |
| Tie-break | `none`, `ready` (derived), `spinning`, `done` | spin, timer complete, reset | `publicTieBreak`, `armTieBreakTimer`, `completeTieBreak`, tie-break endpoints | `state.round.tieBreak.status`; `ready` is synthesized |
| Room/session | `idle`, `active`, `ended` | end interaction, end presentation, end session, reset, start deck/interaction | `endSession`, `endPresentationInteraction`, `controlPresentation("close")`, `resetRound`, `startPresentation`, `startPresentationInteraction` | `state.sessionClosedAt` plus presence/status of round, survey and presentation |
| Legacy multi-question session | `idle`, `active(index)`, `finished` | start, next, end | `startSession`, `advanceSession`, `/api/host/session/*` | `state.session` + `round.status`; **not used by the current UI** |
| Auth/setup | `unconfigured`, `setup_in_flight`, `configured_locked`, `authenticated` | setup, login, logout, rotate secret | `initAuth`, `/api/host/setup`, `/api/host/login`, `/api/host/logout` | `authRecord`, `setupCode`, `setupInFlight`, cookie |
| Persistence | `clean`, `dirty`, `saving`, `saved`, `corrupt_recovery`, `shutting_down` | save, shutdown, corrupt load | `scheduleSave`, `persistState`, `loadState`, `shutdown` | `saveTimer`, `saveChain`, `shuttingDown`, state file |
| Update check | `disabled`, `idle`, `checking`, `available`, `current`, `error` | check, force check, cache expiry | `getUpdateStatus`, `updateCache`, `updateCheckPromise` | timestamps + promise + cache |
| Rate limits | per-window counters | request, reset | `loginAllowed`, `voteAllowed`, `qrAllowed` | maps with `count`/`resetAt` |

The three important domain observations:

- `presentation` and `interaction` are **orthogonal**. A deck can be live while a
  poll is open; a survey can be closed while the deck is still live.
- `state.sessionClosedAt` currently means both “the audience room is ended” and
  “the survey is closed”. That is why `publicState().closed` changes meaning
  depending on whether a survey object exists.
- `publicState()` is a projection, but it is also the de-facto state contract for
  every client. Its branch order is the machine: survey first, then hands, then
  poll, then no interaction.

#### Canonical room/interaction chart

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> poll_open: OPEN_POLL
  idle --> hands_open: OPEN_HANDS
  idle --> survey_open: START_SURVEY
  poll_open --> poll_revealed: REVEAL(host/timer)
  poll_open --> idle: RESET
  poll_revealed --> idle: RESET / NEXT
  hands_open --> hands_closed: CLOSE_HANDS
  hands_closed --> idle: RESET
  survey_open --> survey_closed: CLOSE_SURVEY(host/timer)
  survey_closed --> idle: RESET
  poll_open --> idle: END_INTERACTION
  poll_revealed --> idle: END_INTERACTION
  hands_open --> idle: END_INTERACTION
  hands_closed --> idle: END_INTERACTION
  survey_open --> survey_closed: END_INTERACTION
  survey_closed --> ended: END_SESSION
  idle --> ended: END_SESSION
  ended --> idle: RESET
```

`END_PRESENTATION` is a room-level action: it closes the presentation and ends
the audience room. `END_INTERACTION` clears the current interaction but leaves a
live deck live. `END_SESSION` ends the audience room; if a deck is live it stays
ready to be reopened.

#### Canonical presentation chart

```mermaid
stateDiagram-v2
  [*] --> none
  none --> ready: CREATE
  ready --> ready: ADD/DELETE SLIDE
  ready --> live: START
  live --> live: CONTROL / INTERACTION
  live --> closed: CLOSE
  closed --> ready: REOPEN / ADD SLIDE
  ready --> ready: DISCARD DECK
  closed --> live: REOPEN then START
  live --> ready: DISCARD? (blocked while live)
```

Guards that must stay explicit:

- `CREATE` is illegal while `live`.
- `START` is illegal while an interaction is open.
- `ADD/DELETE/DISCARD` are illegal while `live`.
- `CONTROL` requires `live`.
- A controller token is valid only while `ready` or `live`.
- `view` may only be `poll`/`hands`/`survey` when the matching interaction exists;
  otherwise it must be `slides`.

#### Tie-break submachine

```mermaid
stateDiagram-v2
  [*] --> none
  none --> ready: poll revealed with tie and spinOnTie
  ready --> spinning: SPIN
  spinning --> done: TICK
  done --> [*]
```

`ready` is synthesized by `publicTieBreak()` and never stored. That is fine, but
it should be named and tested as a derived state rather than left as an implicit
fallback.

### 3.2 Client machines

| Surface | States | Where | Notes |
| --- | --- | --- | --- |
| Audience screen (`player.js`) | `connecting`, `error`, `waiting`, `presentation`, `vote`, `voted`, `hands`, `results`, `survey`, `surveyDone`, `surveyResults` | `showScreen`, `renderScreen`, `handleState` | `voted` is not a server state; it is “round open + I already voted”. `surveyDone` is “all questions answered”. |
| Audience vote | `selecting`, `submitting`, `voted`, `updated`, `closed`, `error` | `renderVoteScreen`, `renderVotedScreen`, `voteForm` submit | `selectedOption`, `submitting`, `changingVote`, `myVote`, `voteWasUpdated` form the state. |
| Audience survey | `question(index)`, `saving`, `review`, `complete`, `closed-results` | `renderSurveyQuestion`, `renderSurveyDone`, `saveSurveyAnswer`, `renderSurveyResults` | `surveyIndex`, `surveyAnswers`, `surveyBusy`, `surveyReturnToReview` form the state. |
| Audience hands | `down`, `up`, `toggling`, `closed` | `renderHands`, `handsToggle` | `myHandRaised`, `handsBusy`. |
| Connection (`common.js`) | `connecting`, `online`, `offline`, `stopped` | `LiveConnection` | Explicit-ish, with backoff and visibility wake. |
| Projector (`present.js`) | `auth`, `setup`, `display`; display uses `slides/poll/hands/survey` | `init`, `applyPresentation`, `showDisplay`, `refreshDisplayState`, `renderDisplay` | `presentation.status`, `displayView.hidden`, `displayDismissed`, `fitMode`, `uploading`. |
| Projector upload | `idle`, `preparing`, `uploading`, `ready`, `error` | `handleFiles`, `prepareImage`, `uploadImage`, `uploadPdf` | `uploading` is the only guard. |
| Controller (`controller.js`) | `login`, `no-presentation`, `ready`, `live`, `ended`; tabs `slides/poll/hands`; interaction `poll_open/poll_revealed/hands_open/hands_closed/survey_open/survey_closed` | `render`, `renderTabs`, `renderInteraction`, `renderSurveyInteraction`, `refresh` | `controlBusy`, `refreshBusy`, `scrollInFlight`, `activeTab`. |
| Host console (`interactions.js`) | `auth(login/setup)`, `console`; view `boot/setup/open/results/survey/surveyResults`; setup mode `poll/hands`; single/multi; wheel `closed/open/spinning/winner` | `showAuth`, `setView`, `applyState`, `showStage`, `showResults`, `showSurvey`, `showSurveyResults`, `showWheel` | `actionInFlight`, `currentView`, `draftQuestions`, `activeQuestionIndex`, `wheelIsOpen`, `wheelSpinBusy`, `wheelWinnerId`. |
| Setup draft | `clean`, `dirty`, `saving`, `restored`, `imported` | `saveDraft`, `loadDraft`, `debounceSaveDraft`, import/export | `localStorage` draft version 2 plus legacy v1. |
| Customizer | `closed`, `open-clean`, `open-dirty`, `saving`, `saved`, `error` | `openCustomizer`, `closeCustomizer`, `saveTheme`, `resetTheme` | `savedTheme`, `draft`, `pendingLogoFile`, `removeLogo`. |
| Landing | `unknown`, `inactive`, `active` | `refreshState`, `setEndState` | `presentationLive`, `surveyLive`. |
| Share | `loading`, `ready`, `error`; QR `loading/ready` | `loadShare`, `setShareLink`, `showError` | `qrLoaded`. |
| Thanks | `watching`, `standby`, `ended` | `watchForStandby`, `startStandbyWatch` | `audienceThanks`, `standbyTimer`. |
| Updates | `checking`, `available`, `current`, `disabled`, `error` | `checkForUpdates`, `render` | `checkAgain` busy state. |

---

## 4. Illegal states and hazards found

These are the places where the implicit machine currently permits states that
the UI does not intend.

### 4.1 `closed` means two different things

`publicState()` sets `closed: true` for a closed survey and also for an ended
room. Clients compensate:

- `player.handleState()` redirects to `/thanks` only when
  `state.closed && !state.survey?.results?.length`.
- `renderScreen()` sends a closed survey with results to `surveyResults`, but a
  closed survey without results to `/thanks`.
- `thanks.js` treats `closed === false` as “standby” and redirects to `/join`.

This is the single largest source of special cases. The contract should expose
`room.phase` and `interaction.phase` separately; `closed` should remain only as a
compatibility field.

### 4.2 `endSession()` no-ops when a survey is already closed

`endSession()` begins:

```js
if (state.survey) {
  closeSurvey("host");
  return;
}
```

If `state.survey.status === "closed"`, `closeSurvey()` returned `false` and the
function returned without ending the room or clearing the survey. The host
console then navigated to `/thanks-host` anyway, while the audience remained on
the survey results because `closed` was still true.

**Fixed.** `endSession()` now distinguishes an open survey (close-only for
backward compatibility) from a closed survey (end the room). Explicit
**End session** paths call `POST /api/host/end-room`, which always ends the room,
and **Finish survey** calls `POST /api/host/survey/close`. Regression coverage is
in `tests/unit.mjs`.

### 4.3 Survey-ending behavior differs by surface

The old surfaces used four different transition tables:

- Host console **Finish survey** called `/api/host/end`.
- Host console **Back to setup** called `/api/host/reset`.
- Projector **End interaction** branched by interaction type.
- Controller **Back to slides** always called
  `/api/presentation/interaction/end`, clearing a survey and its results.
- Landing **End session** called `/api/host/end`.

**Resolved.** The intent is now explicit:

| Surface action | Endpoint | Result |
| --- | --- | --- |
| Finish survey | `POST /api/host/survey/close` | Close, retain results on `/join`, projector returns to slides |
| End interaction (survey, live deck) | `POST /api/host/survey/close` | Same as Finish survey |
| End interaction (poll/hands) | `POST /api/presentation/interaction/end` | Clear interaction, projector returns to slides |
| End session | `POST /api/host/end-room` | End the room, clear the interaction, keep a live deck ready |
| Legacy finish-survey call | `POST /api/host/end` | Backward-compatible close-only while a survey is open |

### 4.4 Presentation and interaction are not consistently co-cleared

`createPresentation`, `addPresentationSlide` and `deletePresentationSlide` can
run while a closed survey or a closed round exists. They do not clear
`state.round`, `state.survey`, `state.session` or `state.sessionClosedAt`.
`startPresentation()` clears all of them, but only on the start path. This
creates reachable combinations such as:

- presentation `ready` + survey `closed` + `sessionClosedAt` set,
- presentation `closed` + survey `closed`,
- presentation `ready` + round `revealed`.

Some are harmless because `publicState()` prefers the survey/round. They are now
explicit through `phase` and `presentation.view`: a closed survey can coexist
with a ready/live deck as `survey_closed`, and the projector stays on slides
unless `activeView === "survey"`.

### 4.5 The legacy session machine is dead code in the current UI

`startSession()` / `advanceSession()` and `/api/host/session/*` are still live,
and `state.session` is still serialized and exposed. The current host UI uses
`/api/host/survey/start` for multi-question sessions. `nextSessionQuestion()` and
the `state.session` branches in `applyState()` are therefore unreachable from the
normal UI. This is a DX/AX trap: an agent reading the code will believe multiple
poll questions are a supported path when the actual UI path is surveys.

**Kept for compatibility and marked deprecated.** The current UI uses surveys;
the legacy endpoints remain so older state/API clients do not break. Do not add
new behavior to `state.session`.

### 4.6 Duplicated “is an interaction visible?” logic

The expression was re-derived in at least four places. `interactions.applyState`,
`landing.refreshState` and `present.updateHeaderActions` now prefer
`state.interaction.active`; `player.renderScreen` still uses the round/survey
fields because it must also distinguish survey results. The derived fields are
the source of truth for new code.

### 4.7 Dead local flags

**Removed.** `present.js: displayDismissed` and the `lastStateNow` variables in
`player.js` / `interactions.js` were deleted.

`queueScroll` / `sendScroll` still serialize with `scrollInFlight`,
`pendingScroll`, `lastScrollRatio` and `scrollTimer`; that is a local transport
machine and is intentionally left near the scroll event.

### 4.8 Timers are effects embedded in transitions

**Centralized.** `clearInteractionTimers()` now clears the reveal, tie-break and
survey timers in one call, and all interaction-ending transitions use it. Timer
arming remains next to the transition that needs the effect.

---

## 5. Options considered

| Option | UX | DX | AX | Risk | Verdict |
| --- | --- | --- | --- | --- | --- |
| **A. Keep implicit state, add docs only** | 2/5 — bugs remain; clients keep diverging | 2/5 — every change requires reading all surfaces | 2/5 — prose drifts from code | Low | Not enough |
| **B. Add XState/robot to all clients and server** | 4/5 — formal, visual | 3/5 — new dependency, build/bundle, server integration | 4/5 — inspectable machines | High | Overkill for a single-process offline app |
| **C. Server-authoritative statecharts + pure client selectors** | 5/5 — one authority, illegal states blocked | 4/5 — plain functions, no dependency, exhaustive tests | 5/5 — one contract, generated diagrams | Medium, staged | **Chosen** |
| **D. Collapse everything into one enum** | 1/5 — loses orthogonal deck/interaction states | 1/5 — every action fights the enum | 1/5 — misleading | Low | Wrong model |

Option C wins because Room Check’s hard part is not animation or concurrency in
the browser; it is deciding **which authority owns the room** after a timer, a
host click, a controller tap and a stale poll arrive in different orders. That is
a server problem. Once the server exposes a clean phase, the client machines
become simple projections.

---

## 6. Implemented contract

### 6.1 Server state shape

The derived fields are now present in `publicState()` (additive; existing fields
remain for compatibility):

```json
{
  "phase": "idle | poll_open | poll_revealed | hands_open | hands_closed | survey_open | survey_closed | ended",
  "interaction": {
    "kind": "poll | hands | survey | null",
    "phase": "none | open | revealed | closed",
    "active": true
  },
  "presentation": {
    "phase": "none | ready | live | closed",
    "view": "slides | poll | hands | survey"
  }
}
```

`closed` remains for older clients but is a compatibility alias, not a source of
truth. New code should use `phase` and `interaction`.

### 6.2 Event names

Use the vocabulary from the UI, not database-looking names:

```text
OPEN_POLL, OPEN_HANDS, REVEAL_POLL, CLOSE_HANDS,
START_SURVEY, CLOSE_SURVEY, END_INTERACTION,
START_PRESENTATION, CLOSE_PRESENTATION, END_SESSION, RESET,
SPIN_TIEBREAK, COMPLETE_TIEBREAK
```

Each event has guards and a small effect list. Examples:

| Event | Guard | Effects |
| --- | --- | --- |
| `OPEN_POLL` | no open interaction; if deck live, deck must be live | create round, set view `poll`, arm reveal timer, persist, broadcast |
| `REVEAL_POLL` | round open and mode poll | set revealed, clear reveal timer, persist, broadcast |
| `CLOSE_HANDS` | round open and mode hands | set closed, persist, broadcast |
| `START_SURVEY` | no open interaction | create survey, set view `survey`, arm survey timer, persist, broadcast |
| `CLOSE_SURVEY` | survey open | set closed, set room closed marker, clear timer, persist, broadcast |
| `END_INTERACTION` | any interaction | clear interaction, set view `slides`, clear timers, persist, broadcast |
| `END_SESSION` | none | close survey if open, clear interaction, mark room ended, keep live deck, persist, broadcast |
| `RESET` | none | clear interaction and room marker, persist, broadcast |

### 6.3 Client projection rules

- Audience: `selectAudienceScreen(state, local)` returns one of the 11 screens.
  It is pure and unit-testable without a browser.
- Projector: `selectProjectorView(state)` returns `auth`/`setup`/`display` and the
  display mode. Local-only flags (`uploading`, `controlBusy`) stay local.
- Host console: `selectConsoleView(state)` returns
  `boot/setup/open/results/survey/surveyResults`.
- Controller: `selectControllerView(state)` returns
  `login/no-presentation/ready/live/ended` and the active tab.

No client should need to know that `closed` means survey-closed vs room-ended.

---

## 7. Rollout plan

### Phase 0 — contract and documentation — done

- This document.
- Named machines and phases in code comments and tests.
- Added regression tests for derived phases, closed-survey ending and controller
  survey closure.

### Phase 1 — interaction and room contract — done

- `state-machines.mjs` exports pure `describeInteraction(state)` and
  `roomPhase(state)`.
- `publicState()` exposes `phase`, `interaction` and `presentation.phase/view`.
- `openRound`, `startSurvey`, `startPresentation`, `controlPresentation`,
  `discardPresentationDeck`, `startPresentationInteraction`,
  `endPresentationInteraction`, `resetRound`, `endSession` and `endRoomSession`
  use one timer-clearing path.
- The closed-survey `END_SESSION` no-op is fixed and covered by tests.
- `POST /api/host/end-room` and `POST /api/host/survey/close` make the two
  intents explicit; `POST /api/host/end` remains backward-compatible.

### Phase 2 — presentation guards — partially done

- `activeView` is forced back to `slides` when a survey closes or an interaction
  ends, and `renderDisplay()` now respects `activeView`.
- `createPresentation`, `addPresentationSlide` and `deletePresentationSlide` can
  still coexist with a closed interaction; the state is explicit as
  `survey_closed` or `poll_revealed`, not ambiguous. Enforcing a single
  “no closed interaction while editing” rule is a future UX decision.

### Phase 3 — client projections and cleanup — partially done

- Host console, landing and projector prefer `interaction.active`; projector
  rendering follows `presentation.activeView`.
- Dead flags (`displayDismissed`, `lastStateNow`) were removed.
- The legacy `state.session` API is kept and marked deprecated, not removed.
- The audience renderer still uses round/survey fields because it has to handle
  survey results and local answer state together.

### Verification

Last run: `npm run check`, `npm run version:check`, `npm run test:unit` (30/30),
`npm run test:smoke` (15 workflows) and `npm run preflight` (ready, no-backup
warning). The smoke suite now ends a closed survey through the real host UI and
confirms the audience reaches `/thanks`.

The server is split into `server/config.mjs`, `server/domain.mjs`,
`server/routes.mjs`, `server/update.mjs`, `server/errors.mjs`,
`server/runtime.mjs`, `server/events.mjs`, `server/view.mjs`,
`server/persistence.mjs`, `server/presentation.mjs` and
`server/interactions.mjs`; `server.mjs` is the composition root plus auth,
HTTP and realtime orchestration. The host console's self-contained pieces live
under `public/host-lib/`.

---

## 8. Invariants

These should become assertions or tests:

1. `round` and `survey` are never both present.
2. At most one interaction is `open` or `revealed`.
3. A closed interaction is never treated as active.
4. `presentation.live` is independent of interaction phase.
5. `presentation.view !== "slides"` implies the matching interaction exists and
   is not `none`.
6. `sessionClosedAt` is set only by `CLOSE_SURVEY`, `END_SESSION`,
   `CLOSE_PRESENTATION` or `END_PRESENTATION`; it is cleared by `RESET`,
   `START_PRESENTATION` and any new interaction.
7. A closed survey always exposes results; a closed poll always exposes results.
8. Every timer is cleared when its subject leaves the state that armed it.
9. A controller token is valid only in `ready` or `live`.
10. Audience state never contains slide URLs or slide bytes.
11. The same event from host, projector and controller produces the same domain
    transition; only the surface’s post-action navigation may differ.

---

## 9. Agent experience (AX) rules

When changing a transition, an agent should be able to answer four questions from
one file:

1. What state is the room in?
2. Which events are legal?
3. What are the guards?
4. What effects and client-visible fields change?

To make that true:

- Keep the machine definition in one module with a stable export.
- Keep a table mapping each event to its HTTP endpoint and UI surface.
- Keep the Mermaid diagrams in this document synchronized with the module.
- Add tests named after events (`END_SESSION from survey_closed`), not
  implementation names.
- Treat `publicState()` as a projection with a versioned contract. Do not add
  another client-only interpretation of `closed`.

The intended result is not “more abstraction”. It is less guessing: fewer
branches, fewer dead flags, fewer surface-specific definitions of “ended”, and a
single place to change when the room model changes.
