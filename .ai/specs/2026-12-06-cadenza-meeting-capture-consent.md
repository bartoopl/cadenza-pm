# Meeting Capture & Consent

## 📝 TLDR

Cadenza's bot joins a calendar-scheduled Google Meet, captures a speaker-attributed transcript,
and gives the owner the tools to disclose recording and stop it on an objection. No code or
product exists yet — this is the first feature of a greenfield project. The owner connects their
Google Calendar, assigns upcoming meetings to a Project, and the bot joins at the scheduled time.
This is the entry point for the entire product: every later feature (extraction, issue creation,
client comms) depends on this one producing a trustworthy Transcript.

**Scope note (resolved at review):** this spec originally also covered manual transcript upload
and the GDPR retention sweep. A fresh-context review flagged that both pass this spec's own
independence test ("would it function without the others?") and have nothing to do with consent
— split out to **Manual Transcript Upload** (`2026-12-06-cadenza-manual-transcript-upload.md`)
and **Transcript & Recording Retention Sweep**
(`2026-12-06-cadenza-transcript-retention-sweep.md`). Both extend this spec for the
`Transcript`/`Segment` schema, which this spec owns.

## 📝 Problem Statement

Agency owners and small dev teams who code with an AI agent lose meeting context: client/team
calls produce decisions and commitments that live only in someone's memory or scattered informal
notes, re-watchable only by re-sitting through the recording. There is no existing mechanism —
this is the first capability of a new product. Cadenza's App Spec
(`.ai/specs/2026-12-06-app-spec-cadenza.md`, WF1) sets the target: every assigned meeting should
produce a ready Transcript within 5 minutes of ending, as the first leg of K1 (meeting → Linear
lead time, target ≤ 1 h).

## 📝 Proposed Solution

Join via Vexa (self-hosted, Apache-2.0 meeting-bot API — `docs.vexa.ai`), behind a
`MeetingBotAdapter` interface so Attendee can be swapped in later without touching domain logic.
Google Calendar via a `CalendarAdapter`. A `Meeting` row is created the instant a calendar event
with a Meet link is seen — before assignment, before the bot joins — so a meeting is never
silently invisible even if nothing downstream ever happens to it.

**Consent mechanism — the core design decision in this spec.** The original assumption (carried
from the App Spec's first draft) was that the bot itself would announce recording and detect a
participant's refusal. Research against Vexa's actual API reference, done while drafting this
spec, found that capability doesn't exist: Vexa's docs explicitly mark bot-side chat-send as
**"Not implemented,"** its TTS `speak` endpoint **returns `404`** in the open-core stack it
ships, and there is no participant-join/leave or chat-message event stream for Google Meet. A
competitor, Recall.ai, documents a chat-pin consent-notice pattern — Vexa documents nothing
comparable. Building toward an unconfirmed or absent vendor capability would have meant shipping
either nothing or a half-working feature. The adopted design instead:

1. The bot joins with a clearly self-identifying display name (`bot_name`, a real, documented
   Vexa config parameter) — e.g. `"Cadenza (recording)"` — as a passive visual notice in the
   participant list. This is the only consent-adjacent capability Vexa's docs actually confirm.
2. Cadenza reminds the owner, in the Meetings list and/or at join time, to verbally disclose
   recording themselves — a UI nudge, not an automated mechanism.
3. If a participant objects at any point, the owner — who is present in the meeting — manually
   marks the meeting discarded. This is a single, always-available action, not a multi-step flow.
4. Recording proceeds by default on silence (`implied_consent`, confirmed default policy) —
   nothing blocks capture unless the owner actively discards it.

This trades an unbuildable automated guarantee for a cheaper, honest one: Cadenza can prove it
reminded the owner and that a discard, once triggered, is complete and irreversible; it cannot
prove the owner actually spoke the disclosure out loud, and says so nowhere in its own UI as a
false guarantee. **This spec's discard cascade must not record `Segment.text` or
`objection_note` content anywhere outside the deleted rows themselves (see Edge Case 4 and Risks
below) — a "deletion" that leaves transcript content sitting in an audit log is not a deletion.**

## 📝 Architecture

No existing codebase or architecture conventions exist yet (greenfield project, Apache-2.0,
self-hostable per the App Spec's `docker compose` decision). Proposed layering, to be confirmed
by whoever sets up the initial scaffold (out of this spec's scope — this spec describes behavior,
not a framework choice):

```
Calendar poll/webhook ──▶ CalendarAdapter ──▶ MeetingService ──▶ Meeting (created unassigned)
                                                     │
Owner assigns to Project ───────────────────────────┘
                                                     │
scheduled_start reached ──▶ MeetingBotAdapter.join() ──▶ Vexa bot (joins, bot_name set)
                                                     │
Vexa webhook/poll: transcript segments ──▶ TranscriptService ──▶ Transcript + Segment rows
                                                     │
Owner "discard" action ──▶ ConsentService ──▶ hard-delete cascade ──▶ MeetingDiscarded event
```

`MeetingBotAdapter` and `CalendarAdapter` are the two sanctioned extension points (App Spec §0
C1/C2) — a self-hoster swaps Vexa for Attendee, or Google Calendar for Outlook later, without
touching `MeetingService`/`TranscriptService`/`ConsentService`. No other module in the App Spec's
Phase 1 scope (Extraction & Approval Queue, Agent-Ready Issue Creation) is a consumer of this
feature yet at build time — they read `Transcript.status = ready`, which this feature produces,
but implementing them is explicitly out of scope here.

## 📝 Data Model

All entities below are defined in the App Spec §1.4; reproduced here with this feature's exact
field set. `Transcript` and `Segment` are **owned by this spec** — Manual Transcript Upload and
Transcript & Recording Retention Sweep both write to or read this same schema without redefining
it.

**Meeting**
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| project_id | relation→Project | conditional | required only once `assignment_status = assigned` |
| assignment_status | select(unassigned, assigned, ignored) | yes (system) | default `unassigned` |
| calendar_event_id | text | yes | |
| platform | select(google_meet) | yes | MVP: Meet only |
| scheduled_start / scheduled_end | datetime | yes | |
| ended_at | datetime | no | null until the meeting ends |
| join_url | text | no | absent for non-Meet/phone-dial-in — Meeting still created |
| bot_status | select(scheduled, joining, in_lobby, recording, not_captured, completed, manual_upload) | yes (system) | |
| not_captured_reason | select(lobby_timeout, policy_rejected, consent_refused_discarded, technical_error, event_cancelled, unassigned_at_start) | conditional | required if `bot_status = not_captured` |
| consent_outcome | select(proceeding, refused_discarded) | yes (system) | derived from `RecordingConsent.objection_reported` on this Meeting — **written in the same transaction as `RecordingConsent`, never as a separate follow-up write** (see Risks: a non-atomic update here is the one correctness gap a reviewer flagged) |
| language_hint | select(pl, en, mixed) | no | |

**RecordingConsent** (one row per Meeting, not per participant — there is no per-participant
signal to populate a multi-row structure from; kept as its own table rather than inlined onto
`Meeting` so the objection audit trail — who reported it, when, and why — stays isolated from the
Meeting's own operational fields)
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| meeting_id | relation→Meeting, unique | yes | |
| announcement_method | select(member_verbal) | yes (system) | single value in MVP |
| objection_reported | boolean | yes (system) | default `false` |
| objection_reported_by | relation→Member | conditional | required when `objection_reported = true` |
| objection_reported_at | datetime | conditional | required when `objection_reported = true` |
| objection_note | text | no | optional free-text context — **sensitive**: may contain third-party content; never copied into an audit log (see Risks) |

**Transcript**
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| meeting_id | relation→Meeting, unique | yes | one Transcript per Meeting |
| provider | select(vexa, manual_upload) | yes | `attendee` added when that adapter ships |
| status | select(processing, ready, failed) | yes (system) | |
| quality_flag | select(none, low_confidence) | yes (system) | set when capture covers less than a configured % of actual duration |

**Segment**
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| transcript_id | relation→Transcript | yes | |
| speaker_label | text | no | raw label; null for untagged input |
| start_offset_ms / end_offset_ms | integer | yes | |
| text | text | yes | **sensitive** — verbatim meeting content, potentially naming third parties; never copied into an audit log (see Risks) |
| source | select(bot, manual_upload) | yes (system) | |

**AuditLogEntry** (new in this spec — referenced by the discard cascade below)
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| meeting_id | relation→Meeting | yes | the only linkage kept **after** a discard — the Meeting row itself may also be retained in a minimal form, or this entry may be the sole surviving trace; either way |
| event | select(meeting_discarded) | yes (system) | one value in this spec; the retention-sweep spec adds its own |
| occurred_at | datetime | yes (system) | |
| reason_code | select(owner_reported_objection) | yes (system) | metadata only |
| **explicitly excludes** | — | — | `Segment.text`, `RecordingConsent.objection_note`, or any other verbatim content — **a GDPR-sensitive deletion is not complete if content survives here** |

## 📝 API Contracts

Conceptual, not endpoint-literal (no framework is chosen yet):

- `ConnectCalendar(oauth_code) → CalendarConnection` — owner-initiated, one-time per Workspace.
- `AssignMeeting(meeting_id, project_id) → Meeting` — rejected (422-equivalent) if the Project has
  no configured Playbook.
- `IgnoreMeeting(meeting_id) → Meeting` — sets `assignment_status = ignored`.
- `DiscardMeeting(meeting_id, note?) → Meeting` — the owner's manual objection-report action;
  always available while `bot_status` is `joining`/`in_lobby`/`recording`; triggers the full
  delete cascade (writing `Meeting.consent_outcome` and `RecordingConsent.objection_*` in one
  transaction) and fires `MeetingDiscarded`.
- Internal, not owner-facing: `MeetingBotAdapter.join(meeting)`, `.leave(meeting)`,
  `CalendarAdapter.listUpcoming()`, both behind their adapter interfaces per the Architecture
  section.

## 📝 UI/UX

- **Meetings list** (owner, primary surface): every `Meeting` from the moment its calendar event
  is seen, regardless of assignment state — unassigned ones visibly flagged, not hidden. One
  assign action, one ignore action per row.
  - Pattern note: self-hosted meeting-bot/consent tools near-universally surface the bot's
    presence passively (a named participant) rather than an in-call banner they control — this
    matches what Vexa's docs actually support and is not a regression from an industry norm
    Cadenza is uniquely missing.
- **Pre-join reminder**: a visible banner/checklist item on an `assigned` Meeting as
  `scheduled_start` approaches — "Remind yourself to announce recording" — dismissible, never
  blocking.
- **In-meeting discard action**: surfaced wherever the owner would be checking Cadenza during a
  live call — most plausibly a persistent "Discard this meeting" control on the Meeting's detail
  view, reachable in one click, with a confirmation step (irreversible, full data loss by design).

No `Prototype:` reference — no design has been produced yet; `om-ux-design` can be invoked
separately once this spec is accepted.

## 📝 Edge Cases & Failure Scenarios

1. **OAuth is denied or the Calendar token expires.** Meetings list shows a "reconnect" state;
   already-captured Meetings and Transcripts are untouched — no data loss on a token problem.
2. **The host never starts the meeting, or it's cancelled after the bot was scheduled.** Bot
   waits until `scheduled_end` + a grace period, then gives up; `not_captured_reason =
   event_cancelled`. The bot must release its Vexa slot — a bot stuck "waiting" indefinitely
   blocks the next meeting's capture.
3. **The owner never assigns the Meeting to a Project before `scheduled_start`.** A grace window
   (`Workspace.meeting_unassigned_grace_minutes`, default 10) gives a buffer; past it,
   `MeetingAssignmentTimedOut` fires, `bot_status → not_captured`, reason
   `unassigned_at_start`, owner notified. Never a silent, permanent `unassigned` state.
4. **An objection is reported mid-meeting, after some of the meeting was already captured.** The
   **entire** recording is discarded, not just the post-objection portion — an accepted,
   deliberate trade-off (prevents partial-consent ambiguity), but the owner must see why
   ("Meeting discarded: you marked consent refused at HH:MM") so the data loss is never a silent
   disappearance. **The `AuditLogEntry` this writes carries only `reason_code` and timestamps —
   never the `objection_note` or any `Segment.text`** (flagged by review as the one place this
   design could accidentally undermine its own "complete deletion" claim).
5. **A participant objects but the owner doesn't notice or act in real time.** This is the
   mechanism's known, stated limit — there is no automated backstop, because none exists to
   build on Vexa today. Not a bug to fix in this spec; a documented operational reliance.
6. **Vexa disconnects mid-meeting (network drop).** A transcript covering less than a configured
   % of actual duration is tagged `quality_flag = low_confidence`, not presented as complete —
   protects downstream extraction from silently treating a truncated transcript as whole.
7. **Vexa's API itself errors or is unreachable at join time** (distinct from a lobby wait — this
   is the vendor's own service failing, mapped to `not_captured_reason = technical_error`).
   Retry once with backoff; if it still fails, surface the failure to the owner exactly like any
   other `not_captured` outcome (never a silent retry loop with no visible end state) — same
   notification path as scenario 2.
8. **No Meet join URL exists** (phone dial-in, unsupported platform). The `Meeting` row still
   exists (created from the calendar event regardless) but is immediately `not_captured`,
   directing the owner to Manual Transcript Upload (separate spec) — without the row existing up
   front, the meeting would vanish with no record it was even missed.
9. **The calendar event is rescheduled after the `Meeting` row exists.** If `bot_status =
   scheduled` (bot not yet joining), update `scheduled_start`/`scheduled_end` in place,
   `MeetingRescheduled` fires, the grace window re-anchors. If the bot is already
   `joining`/`in_lobby`/`recording` when the reschedule/cancel arrives, treat it like scenario 2.
10. **Calendar API transient errors / rate limiting during polling.** Retry with backoff; a
    temporary Calendar API outage must not create duplicate `Meeting` rows on recovery (the
    `calendar_event_id` idempotency key already prevents this — this scenario just confirms the
    retry path reuses it, not a new mechanism).
11. **A meeting participant (not a Cadenza user) wants their own speech erased before the
    retention window elapses.** **Stated MVP limitation, not solved here:** the only erasure
    paths in MVP are the owner's manual discard (mid-meeting only) and the time-based retention
    sweep (separate spec). There is no self-service erasure request flow for a non-user data
    subject. Flagged explicitly so this is a known gap, not a silent oversight — a future spec
    should address it if it becomes a real request.

## 📝 Risks & Impact Review

- **Hard-to-reverse:** the discard cascade is, by design, an irreversible hard delete. No
  soft-delete, no trash/undo window — any retry or correction logic must happen *before*
  confirming a discard, never after.
- **"Complete deletion" is only true if the audit trail stays metadata-only.** The `AuditLogEntry`
  model above explicitly excludes `Segment.text` and `objection_note`. Any implementation that
  logs a stack trace, a request body, or a debug dump containing transcript content on discard
  silently breaks this guarantee — call this out in code review, not just this spec.
- **`Meeting.consent_outcome` and `RecordingConsent.objection_reported` must be written
  atomically.** They are two fields on two different rows describing the same fact; a crash
  between writing one and the other would leave a Meeting that looks "proceeding" while its
  consent row says otherwise (or vice versa), with no reconciliation path. The `DiscardMeeting`
  contract above states this must be one transaction — call out in implementation review if it
  isn't.
- **Compatibility:** this is a greenfield feature — no existing contract to break. The adapter
  boundary (`MeetingBotAdapter`, `CalendarAdapter`) is the one surface worth protecting from day
  one, since swapping Vexa→Attendee or Google Calendar→Outlook is an explicit roadmap item (App
  Spec §0); avoid leaking Vexa-specific fields (e.g. its `bot_name` string format) past the
  adapter into domain code.
- **Who bears the impact of the consent-mechanism trade-off:** the owner bears the operational
  burden (must remember to disclose, must notice an objection); meeting participants bear the
  residual risk of an unnoticed objection going unenforced, and currently have no self-service
  erasure path (Edge Case 11). This is a direct, now-documented consequence of Vexa's current
  capability, not a product oversight — but it should be stated plainly in Cadenza's own
  user-facing copy (e.g. onboarding), not just in this spec.
- **Vendor dependency:** Vexa is pre-1.0 (`v0.12` referenced in its own docs) and open-source;
  features currently 404ing in open-core (`speak`, bot-chat) could ship later, which would make
  the "Member reminder only" design conservative, not wrong — worth re-checking before a v2 of
  this feature, not a reason to delay MVP.

## 📝 Decisions in play

No `product-brief.md` exists for this project (App Spec was authored directly from a brief, per
the App Spec's own TL;DR) — this section is omitted per the template's "omit when none" rule.
The governing decisions instead come from the App Spec itself: Q11 (any objection discards the
whole meeting), Q15 (silence = implied consent), Q-NB12 (mid-meeting revocation handled by the
same single discard action, not a separate mechanism) — all cited inline above.

## 📋 Phasing

- **Phase 1 — Calendar connect & Meeting assignment** (US-1.1, US-1.2): the owner can see and
  triage their meetings even before bot capture works. Independently useful: a Meetings list
  with manual Project assignment is a real, if manual, improvement over nothing.
- **Phase 2 — Bot capture & consent** (US-1.3): the live Vexa integration, the self-identifying
  bot name, the owner reminder, and the discard action. This is where automated Transcripts start
  flowing.

## 📋 Implementation Plan

### Phase 1: Calendar connect & Meeting assignment

1. **Calendar OAuth connection.** Owner connects Google Calendar; store the connection per
   Workspace. Test: valid credentials leave the connection in a usable state that a subsequent
   `listUpcoming()` call can read from; invalid/revoked credentials leave it in a "needs
   reconnect" state that blocks `listUpcoming()` with a clear error, not a silent empty list.
2. **Meeting intake.** Poll/webhook-detect calendar events with a Meet link; create a `Meeting`
   row immediately (`assignment_status = unassigned`), idempotent on `calendar_event_id`. Test:
   the same calendar event never produces two `Meeting` rows.
3. **Meetings list UI + assign/ignore actions.** List all Meetings regardless of state; assign to
   a Project (reject if no Playbook) or mark ignored. Test: assigning without a Playbook is
   rejected with a clear message; assigning with one succeeds.
4. **Unassigned grace-window timeout.** Background check fires `MeetingAssignmentTimedOut` past
   `scheduled_start + meeting_unassigned_grace_minutes`. Test: a Meeting left unassigned past the
   window reaches `not_captured`/`unassigned_at_start`, not a silent limbo.
5. **Reschedule/cancel handling.** Calendar webhook updates `scheduled_start`/`scheduled_end` in
   place and re-anchors the grace window, or treats an in-flight capture's cancel like scenario 2.
   Test: a reschedule before bot-join updates the Meeting without creating a duplicate; a cancel
   during capture ends it cleanly.

### Phase 2: Bot capture & consent

6. **`MeetingBotAdapter` + Vexa join.** At `scheduled_start` for an `assigned` Meeting with a
   Playbook, call the adapter to join with `bot_name` set to a self-identifying string. Test: a
   scheduled Meeting transitions `scheduled → joining` at the right time; `bot_name` is set.
7. **Lobby/admission timeout + vendor technical-error handling.** `BotLobbyTimeout` fires after N
   minutes in a lobby; a Vexa API error/unreachability at join time retries once with backoff
   then surfaces `not_captured_reason = technical_error`. Test: a bot stuck in a lobby past the
   timeout, and a simulated join-time API failure, each surface their own distinct notification
   — neither hangs indefinitely or retries silently forever.
8. **Transcript ingestion.** Poll or subscribe to Vexa's transcript endpoint; map segments into
   `Segment` rows as the meeting runs; mark `Transcript.status = ready` on completion. Test: a
   completed meeting produces a `Transcript` in `ready` status with its Segments.
9. **Low-confidence quality flag.** If captured duration covers less than the configured % of the
   Meeting's actual duration, set `quality_flag = low_confidence`. Test: a meeting with a
   simulated mid-call drop is flagged; a complete one is not.
10. **Pre-join / in-meeting owner reminder + discard action.** Surface the "disclose recording"
    reminder and the always-available "discard this meeting" action. Test: discard at any point
    during `joining`/`in_lobby`/`recording` triggers the full cascade (step 11) and is
    unavailable once `bot_status = completed`.
11. **Discard cascade.** On a manual discard, in one transaction: hard-delete any partial
    audio/Transcript/Segment rows for that Meeting, set `Meeting.consent_outcome =
    refused_discarded` and `RecordingConsent.objection_*`, write a metadata-only `AuditLogEntry`
    (never `Segment.text`/`objection_note`), fire `MeetingDiscarded`. Test: after a discard, no
    Transcript/Segment rows remain for that Meeting; an `AuditLogEntry` exists and contains no
    verbatim content; `Meeting.consent_outcome` and `RecordingConsent.objection_reported` agree.
