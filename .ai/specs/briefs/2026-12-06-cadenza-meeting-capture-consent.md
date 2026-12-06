# Meeting Capture & Consent

- Date: 2026-12-06
- Category: feature
- Priority signal: extreme — Phase 1 of §7, P0 in §4's Gap Summary, the one chain with no
  practical workaround (manual note-taking defeats the entire premise); every other feature in
  the MVP depends on this one producing a Transcript.
- Risk signal: low-medium (downgraded from medium-high after research) — all three Vexa-related
  `docs-only` risks in Q-NB13 are now **resolved** by direct research against Vexa's actual API
  docs: it has no announcement/chat/refusal-detection capability (confirmed absent, not just
  unconfirmed) and is live-join-only (manual-upload is text-only anyway, so this was always
  moot). The consent mechanism was redesigned around this — see Agreed direction. Residual risk
  is now operational (the owner must notice and act on a verbal objection in real time), not
  technical.
- Routing: om-spec-writing "Meeting Capture & Consent for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-meeting-capture-consent.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §0 (C1 Vexa, C2 Calendar), §1.3, §1.4
  (`Meeting`, `Transcript`, `Segment`, `RecordingConsent`, `TranscriptRetentionExpired`), §2,
  §3 WF1, §3.5 (Meetings list, upload page), §4 WF1, §5 US-1.1–1.5, §7 Phase 1

## Problem

Agency owners and small dev teams lose meeting context: client/team calls produce decisions and
commitments that live only in someone's memory or scattered informal notes, re-watchable only by
re-sitting through the recording. Cadenza's bot joins a calendar-scheduled meeting, captures a
speaker-attributed transcript, and respects every participant's consent — this is the entry point
for the entire product; without a reliable, GDPR-compliant transcript nothing downstream
(extraction, issue creation) can run. ROI: replaces "re-watch or lose it" with a structured,
retained-but-properly-expiring transcript, and is the first leg of K1 (meeting → Linear lead
time, target ≤ 1 h).

## Agreed direction

In scope:
- **US-1.1** Calendar connect (rung 4 — Cadenza orchestration over C2's extension point). Happy:
  OAuth connects, upcoming Meet-link meetings populate within 1 minute. Failure: OAuth denied or
  token expiry shows a "reconnect" state without losing already-captured Meetings.
- **US-1.2** Meeting→Project assignment (rung 5, new). Happy: pick a Project with a configured
  Playbook; the bot joins at `scheduled_start`. Failure: no Playbook → blocked with a clear
  message (ties to WF3); unassigned past the grace window → `MeetingAssignmentTimedOut` fires,
  visibly marked `not_captured`, never silently dropped (this closed a true dead-end found at the
  Phase 1 challenger gate).
- **US-1.3** Bot joins with a self-identifying display name + the owner is reminded to disclose
  recording verbally themselves; an objection is handled by the owner manually marking the
  meeting discarded (rung 2 for the `bot_name` config, rung 5 new for the reminder UI and the
  discard cascade). **This mechanism was redesigned from the original scoping** — see "Rejected"
  below for why. Happy: silence = implied consent (Q15); normal capture proceeds. Failure: the
  owner marks the meeting discarded on an objection → `MeetingDiscarded`, no audio/transcript
  persists, event is logged with reason + timestamp.
- **US-1.4** Manual transcript upload fallback (rung 5, text-only — **confirmed no ASR
  dependency**, both by architect checkpoint #1's own decision and independently by Vexa's docs
  showing it's live-join-only anyway). Happy: upload a plain-text or speaker-tagged file; prompts
  for Project assignment if not yet set so no orphaned Transcript is ever created. Failure:
  malformed/empty file rejected, no partial record.
- **US-1.5** Scheduled GDPR retention/deletion sweep (rung 5, orchestration of an already-built
  cascade). Happy: daily job hard-deletes Transcripts/Segments past `retention_days_transcripts`,
  reusing the exact cascade US-1.3's discard path uses. Failure: the sweep must be
  idempotent/resumable — never double-process or half-delete a Transcript.

Rejected: building a custom meeting bot or transcription/diarization engine from scratch (Vexa,
with Attendee as a swappable alternative, is the decided integration — §0 C1, adapter-boundaried
so the vendor can be swapped); biometric voice identification for speaker ID (ruled out at Q4 —
display name + calendar e-mail, confirmed once, is the decided mechanism, covered by Extraction &
Approval Queue, not this feature); building a second ASR vendor preemptively (moot — confirmed
unnecessary, upload is text-only). **Also rejected, after research: an automated, bot-side
consent-announcement/refusal-detection mechanism.** Direct fetches of Vexa's open-core API docs
(`bot-overview`, `api/bots`, `concepts`, `how-to/send-a-bot`, `user_api_guide`, the GitHub README,
`security-compliance`) found: chat-send is explicitly "**Not implemented** — no bot-command
(send) backend in the 0.12 core"; the TTS `speak` endpoint "return[s] `404`" in open-core; no
participant-join/leave or chat-message event stream exists for Google Meet; and the
security/compliance page never mentions consent, disclosure, or GDPR. There is nothing to build
an automated mechanism on. The App Spec (§0, §3 WF1, §4, §1.4, §5 US-1.3) was amended accordingly
— the mechanism is now the **owner's own verbal disclosure**, with Cadenza only reminding them to
do it and providing a one-click manual discard action.

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity: which persona, internal or external | `owner` (internal, only MVP role, §2) connects/assigns/discloses/uploads; meeting participants are external with no Cadenza account and **no direct interface to the bot at all** (corrected — originally scoped as acting "through the bot's own interface," which doesn't exist) |
| Entity fields | `Meeting`, `Transcript`, `Segment`, `RecordingConsent` (redesigned to one Member-reported row per Meeting, not per participant) — §1.4 |
| Consent-silence policy (Q15) | Silence = implied consent; `Workspace.consent_silence_policy` defaults `implied_consent`. Note: `host_only`/`require_all` are policy values with no mechanism to evaluate them against today — `implied_consent` is the only operable value until/unless a real per-participant channel ever exists |
| Refusal handling (Q11) | An objection, reported by the owner (not detected automatically), stops recording and discards the **entire** meeting's audio/transcript — never a partial keep |
| Retention (X1, Q-NB5) | `Workspace.retention_days_transcripts` defaults 90 days; the scheduled sweep is this feature's US-1.5 |
| Repo access (Q13) | N/A to this feature — belongs to Agent-Ready Issue Creation (F3) |
| **Vexa consent/announcement capability (Q-NB13 #1–2) — RESOLVED, confirmed absent** | A targeted fetch of Vexa's actual API reference pages (not a generic search) found no chat-send, no working TTS, no participant/chat event stream, and no consent language anywhere in its docs. Design accordingly: no bot-side announcement or refusal-detection exists to build on |
| **Vexa upload capability (Q-NB13 #3) — RESOLVED** | Bot-join-only, confirmed; moot for US-1.4 since upload is text-only |
| Teams/Zoom scope | Google Meet via Vexa is the only MVP-live join target; Teams has named lobby/org-policy edge cases in §1.5 X2 to design for even though full Teams support is not promised as "live" |

## Non-goals

- A custom meeting bot, transcription engine, or diarization service (§0 decided: integrate Vexa/
  Attendee behind `MeetingBotAdapter`, not build)
- Biometric voice identification for speaker attribution (Q4 — out, GDPR Art. 9 concern)
- Any automated, bot-side consent-announcement or refusal-detection mechanism — confirmed not
  buildable on Vexa today; do not design around a future Vexa feature that doesn't exist yet
- Mid-meeting consent revocation handling beyond "the owner can discard at any point" (Q-NB12,
  open, not a distinct mechanism to build — the single discard action already covers this)
- Extraction, approval, or issue creation from the transcript — that's Extraction & Approval
  Queue (F2) and Agent-Ready Issue Creation (F3)

## Affected areas

- §4.5 module: Meeting Capture (behind `MeetingBotAdapter`, `CalendarAdapter`)
- §3.5 pages: Meetings list (owner), Meeting detail / manual-upload page; needs a small "disclose
  recording" reminder surfaced to the owner around join time
- Upstream dependencies: Vexa (or Attendee) self-hosted bot service — grounded, no longer
  `docs-only` for the consent/announcement claim specifically; Google Calendar OAuth app
  registration remains `docs-only` (push vs. poll cadence unconfirmed)
