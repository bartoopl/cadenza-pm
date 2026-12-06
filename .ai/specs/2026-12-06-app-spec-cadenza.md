# App Spec: Cadenza

> **Status:** **CONFIRMED** — Phases 0–5 of the App Spec authoring process are complete; the
> requester confirmed hand-off on 2026-12-06. Business context, domain model, identity, WF1–WF7,
> UI architecture, gap analysis, module architecture, production readiness, user stories,
> cross-story impact matrix, story-to-platform capability-ladder mapping, phasing & role-reversal
> acceptance criteria all written and challenger-gated. Four challenger gates (10 + 5 + 3 + 2
> CRITICAL findings, all fixed inline) and two architect checkpoints (5 + 0 gaps re-scored, 1
> priority correction, 5 open spike candidates logged) — see
> `.ai/specs/app-spec-notes/challenger-phase0.md`, `challenger-phase1.md`,
> `architect-checkpoint1.md`, `challenger-phase2.md`, `architect-checkpoint2.md`,
> `challenger-phase4.md`. All Open Questions Q1–Q15 resolved; Q-NB10 and Q-NB13 (all 4 items)
> since resolved during feature-spec writing, see Changelog; remaining Q-NB7/8/9/11/12/14/15 logged
> non-blocking (pre-implementation spike candidates and PM judgment calls, not scope gaps). MVP
> total: ≈ 65 atomic commits across 3 rollout phases (re-scored from 68 during Feature 1's spec —
> see Changelog), decomposed into 7 feature briefs. **All 7 features now have written specs**
> (9 documents, counting the F1/F3 splits) — `om-spec-writing` has been invoked for each, in
> rollout order; see the Changelog's per-feature status table for the full list.
> **Product:** Cadenza · **Domain:** getcadenza.dev · **Repo / packages / Docker images:** `cadenza-pm`
> **License:** Apache 2.0 (open core) · **Date:** 2026-12-06
>
> The App Spec is a business architecture document that sits above feature specs.
> It is the SINGLE SOURCE OF TRUTH for what Cadenza is, who it serves, and how it maps
> onto the building blocks it integrates. Feature specs are generated from this document.
> If a feature spec contradicts this document, this document wins.

---

## TL;DR

Cadenza is an open-source AI project manager for small software teams and agencies whose
developers already code with AI agents (Claude Code, Codex). It **joins meetings**, turns the
conversation into **decisions, action items, client questions and risks** — each linked to the
transcript moment it came from — and, **after human approval**, files **agent-ready issues** in
Linear (context, files, acceptance criteria, tests, branch name per the team's `PLAYBOOK.md`).
It then **schedules** that work against human and agent capacity, **auto-delegates** internal
Ready issues within capacity (proposes the rest), follows the **PR loop** to a gated merge and
issue closure, and keeps the **client informed** with approved summaries and questions — as a
Gmail draft the owner sends, or sent directly from Cadenza once approved. A **project memory**
(v2) flags commitments that were made and never delivered.

Cadenza **does not build** meeting bots, transcription, a tracker, PR linking or a coding agent —
it orchestrates existing ones (Vexa, Linear, Linear↔GitHub, Cyrus, Google Calendar, Gmail, any
LLM) behind swappable adapters. Its own value is the **glue + judgement layer**: extraction
quality, the approval gate, agent-ready issue writing, capacity-aware scheduling, and (v2)
cross-meeting memory.

**Business model:** self-host free (Apache 2.0); paid hosted edition on getcadenza.dev adds
managed meeting bots, managed coding-agent environments, SSO, support and maintenance.

**Non-negotiables:** nothing reaches a client or the tracker without approval (opt-in "auto" only
for internal items, never client-facing); no merge without a Review Gate; every extracted item
cites its transcript source or is discarded; GDPR-grade consent, data residency (self-host),
retention and deletion of recordings and transcripts.

**MVP (confirmed):** Google Meet via Vexa → extraction → approval queue (Cadenza web UI,
single-user, PL/EN) → agent-ready Linear issues per `PLAYBOOK.md` (repo file access opt-in per
Project) → capacity-aware scheduler (1 member + 1 agent, Cyrus) → auto-delegation of internal
Ready issues → PR loop (Linear↔GitHub, configuration only) → gated merge → client e-mail
(Gmail draft, with a direct-send option) with minimal answer-tracking → manual
**text**-transcript upload as a fallback when the bot can't join (audio-upload diarization is v2,
right-sized at the architect checkpoint).
**v2:** Teams, Zoom, Jira, GitHub Issues, long-term project memory, multiple teams, hosted
edition on getcadenza.dev.

---

## 0. Capability catalog (what we integrate, not build) `Architect`

> Per the requester's instruction, "what the platform already provides" means the **external
> building blocks** below — not the Open Mercato framework (decided in Q8: standalone). Every
> entry is a **claim from vendor docs / the brief**, marked `docs-only` until grounded by a spike
> in Phase 3.

| # | Capability | Building block (default → alternatives) | Covers | Adapter boundary | Grounding |
|---|-----------|-------------------------------------------|--------|------------------|-----------|
| C1 | Meeting bot + recording + diarized transcript | Vexa (Apache 2.0, self-host, MCP) → Attendee | Join Meet by URL (MVP), record, speaker-attributed transcript | `MeetingBotAdapter` | docs-only |
| C2 | Calendar | Google Calendar API → Outlook (later) | Upcoming meetings + join URLs, attendees, busy/free, working hours | `CalendarAdapter` | docs-only |
| C3 | Tracker | Linear (GraphQL API, MCP, Agent SDK) → Jira, GitHub Issues (later) | Issues, projects, cycles, labels, assignees, comments, webhooks | `TrackerAdapter` | docs-only |
| C4 | PR ↔ issue linking & close-on-merge | Native Linear ↔ GitHub integration (issue ID in branch / PR title / magic words) | Link PR to issue, auto-transition on PR open/merge | none — configuration only | docs-only |
| C5 | Coding agent | Cyrus (OSS, self-hostable, Claude Code over Linear's Agent SDK) → Linear Agent (hosted) | Picks up a delegated issue, opens branch + PR | `CodingAgentAdapter` (thin: delegation = assignment in Linear) | docs-only |
| C6 | LLM | Provider-agnostic: Anthropic / OpenAI / local (OpenAI-compatible) | Extraction, issue drafting, summaries, memory matching | `LlmAdapter` | n/a (contract only) |
| C7 | Code host | GitHub (reviews, CI status, branch protection) | Review gate signal (human approval, CI green, agent-reviewer verdict) | via C4 + read-only GitHub API | docs-only |
| C8 | Client e-mail delivery | Gmail API — `drafts.create` (default, Q14a) and `messages.send` (direct-send option, Q14) → Outlook/Graph later | Create a draft in the owner's mailbox, or send directly after approval | `EmailAdapter` | docs-only |

**Capability ladder used in Phase 3:** (1) block already does it → zero code; (2) configuration of
the block; (3) the block's extension point (webhook, MCP, Agent SDK); (4) Cadenza orchestration
logic; (5) new Cadenza domain code → measure twice.

---

## 1. Business Context `PM`

### 1.1 Business Model

Cadenza replaces the project-management labour that sits between "we talked" and "it shipped" for
teams whose implementation work is increasingly done by coding agents. Open core:

| Edition | Who | Pays | Gets |
|---------|-----|------|------|
| **Self-host** | Freelancers, solo devs, privacy-sensitive agencies | Nothing (Apache 2.0) | Full workflow; brings own bot infra (Vexa), own LLM keys, own coding-agent setup — Docker Compose (Q7) |
| **Hosted (getcadenza.dev)** | Agencies and product teams (3–15) that don't want to run infra | Subscription — pricing model open (Q-NB2) | Managed meeting bots, managed coding-agent environments, SSO, support, upgrades/maintenance |

**Who writes the check:** the agency owner / team lead of a 3–15 person team (hosted). Solo
developers are the adoption and contribution funnel (self-host), not the revenue base.

**Flywheel:**
```
More meetings captured
  → richer project memory + better-calibrated extraction (per-team playbook, approval feedback)
    → higher approval rate, less editing, more issues the agent completes first-try
      → PM time saved is visible (weekly report) → team routes more meetings/projects through Cadenza
        → more meetings captured
Open-source side loop:
  self-host users → adapters & playbook templates contributed → broader integrations
    → lower adoption friction for hosted buyers → revenue funds core maintainers
```

#### Checklist
- [x] Paying customer identified — team lead / agency owner of a 3–15 person team, hosted edition
- [ ] Flywheel articulated — drafted; "approval feedback improves extraction" needs a decision on whether Cadenza learns from edits (Q-NB3)

### 1.2 Business Goals

**Primary goal:** cut the meeting → merged-PR → client-report lead time from **24–72 hours today
to within 1 hour**, without losing any commitment made in a meeting.

| # | KPI | Definition | Source | Period | Baseline | Target |
|---|-----|-----------|--------|--------|----------|--------|
| K1 | Meeting → Linear lead time | Median of (`created_in_tracker_at` of each Issue from a Meeting − Meeting `ended_at`) | Cadenza | per week | **24–72 h** | **≤ 1 h** |
| K2 | Agent no-rework rate | Agent-delegated Issues merged with **no** human follow-up commit and **no** re-scope/re-delegation ÷ agent-delegated Issues merged | Cadenza + GitHub | per 4 weeks | none | pending (Q-NB1) |
| K3 | PM hours saved / week | Self-reported weekly PM time vs. pre-Cadenza baseline (weekly 1-question prompt) | Member input | per week | pending (Q-NB1) | pending (Q-NB1) |
| K4 | Client questions closed ≤ 48 h | Client Questions answered within 48 h of `sent_at` ÷ Client Questions sent | Cadenza | per 4 weeks | none | pending (Q-NB1) |
| K5 | Approval acceptance rate | Approved-unedited ÷ all proposed items, per kind (extraction quality / hallucination proxy) | Cadenza | per 4 weeks | none | — |
| K6 | Unowned item rate | Action Items landing in the Unowned Queue ÷ all Action Items (speaker-attribution quality) | Cadenza | per 4 weeks | none | — |

K1 is the headline KPI and drives WF boundaries directly (§3). K2–K4 baselines/targets are
deferred to Q-NB1 (measured from the first weeks of real usage, not invented) rather than
re-blocking Phase 0 — none of K2–K4 changes a domain decision in this phase.

**Secondary goal:** be the reference open-source "PM layer for coding agents" — playbook-driven
issue format other tools can adopt.

**Non-goals (confirmed by requester):**
- Own tracker — Linear stays the system of record for work.
- Own meeting bot / transcription engine — always behind `MeetingBotAdapter`.
- Own coding agent — Cadenza delegates and reads gate signals.
- Automatic merge without a Review Gate.
- Sending anything to a client without approval.

**Additional exclusions (confirmed):**
- No Gantt / resource-planning suite, time tracking, invoicing or CRM.
- No client login in MVP — client interacts by e-mail only (confirmed, Q14).

#### Checklist
- [x] Primary goal stated with measurable outcome — K1 baseline/target confirmed; K2–K4 deferred to post-launch measurement (Q-NB1), not blocking
- [x] Scope exclusions listed — confirmed non-goals + confirmed extras

### 1.5 Constraints `PM`

| # | Constraint | Source | Spec consequence |
|---|-----------|--------|------------------|
| X1 | **GDPR:** recording consent; data can stay on own server; retention and deletion of recordings/transcripts | Requester | Consent record per Meeting; self-host is a first-class edition; retention policy + hard delete cascade (transcript → segments → evidence links; Linear issues keep text but lose the transcript link) |
| X2 | **Teams:** lobby (waiting room) and org policies (anonymous/external bots blocked, recording disallowed by tenant policy) | Requester | Teams is v2, but WF1 defines fallbacks now: bot stuck in lobby → host notified to admit, give up after N min; bot rejected → Meeting marked `not_captured` with reason; manual fallback = upload a pre-transcribed text transcript (confirmed MVP, Q12; right-sized from audio-upload to text-upload at the architect checkpoint) |
| X3 | **Speaker attribution drives ownership:** speaker → person → tracker account; unowned items go to a queue | Requester | Speaker Mapping (display name + calendar e-mail, confirmed once, remembered — Q4); never voice biometrics (avoids GDPR Art. 9 special-category data). Action Items with unresolved owner go to the **Unowned Queue**; never guessed |
| X4 | **Hallucinations:** every item has a transcript source; nothing auto-sent to the client in MVP | Requester | Evidence (≥1 Segment) is a hard invariant of Extracted Item; items without valid Evidence are discarded, not queued; Outbound Messages are always approval-gated, regardless of delivery channel (draft or direct-send) |

### 1.3 Ubiquitous Language

> One term = one meaning everywhere. Note the deliberate split between **Action Item** (what
> Cadenza extracts) and **Issue** (what exists in the tracker) — they are never used
> interchangeably.

| Term | Definition | Source of data | Period |
|------|-----------|----------------|--------|
| **Workspace** | The tenant: one agency/team account, its integrations, members and settings | Cadenza | — |
| **Project** | A unit of client or internal work; maps 1:1 to a tracker project and has one Playbook | Cadenza ↔ Linear project | — |
| **Client** | The external organization a Project is delivered for; has Client Contacts | Cadenza | — |
| **Client Contact** | A named external person at a Client who receives Outbound Messages and answers Client Questions | Cadenza | — |
| **Member** | A human in the Workspace (owner, developer) with a calendar and capacity | Cadenza + Calendar | — |
| **Coding Agent** | A non-human assignee (Cyrus) that executes Issues | Linear | — |
| **Meeting** | A calendar event Cadenza is asked to attend, with participants and a join URL | Calendar (C2) | — |
| **Recording Consent** | Per-Meeting record of how consent was announced and each participant's response | Cadenza (bot announcement + responses) | per meeting |
| **Transcript** | Diarized text of a Meeting, made of Segments | Meeting bot (C1) or manual upload | — |
| **Segment** | A contiguous utterance: speaker, start/end offset, text; the unit of Evidence | C1 / upload | — |
| **Evidence** | A reference from any Extracted Item back to one or more Segments | Cadenza | — |
| **Extracted Item** | A candidate produced by Extraction; has a kind: **Decision**, **Action Item**, **Client Question**, **Risk** | Cadenza (LLM, C6) | — |
| **Approval Queue** | Per-Workspace list of Extracted Items and Outbound Messages awaiting a human verdict | Cadenza | — |
| **Speaker Mapping** | The resolution of a transcript speaker label to a Member or Client Contact (by display name + calendar e-mail, confirmed once by a human), and from a Member to a tracker user | Cadenza | per Workspace, reusable |
| **Unowned Queue** | The part of the Approval Queue holding any Extracted Item whose owner (Action Item) or speaker (any kind) could not be resolved to a Member/Client Contact; must be resolved by a human before approval | Cadenza | — |
| **Provisional Contact** | A stub Client Contact auto-created the first time a speaker is seen who isn't a Member or an existing Client Contact (name only, no e-mail yet); a human confirms or merges it before anything tied to that speaker can be approved | Cadenza | — |
| **Needs-Your-Call Queue** | The view listing Issues with `delegation_blocked_reason ≠ none` — client-facing Issues that are never auto-delegated, plus any Issue the scheduler couldn't auto-delegate for a capacity/readiness reason; a Member resolves each with a manual decision | Cadenza | — |
| **Approval** | A human verdict on a queued item: approve / edit-and-approve / reject / merge-into-existing | Cadenza | — |
| **Auto Mode** | Per-Project opt-in that auto-approves **internal, non-client-facing** Action Items only | Cadenza settings | — |
| **Playbook** | The team's `PLAYBOOK.md`: Definition of Ready, Issue Brief template, branch naming convention, review rules | Repo file (location — Q-NB4) | — |
| **Issue Brief** | The agent-ready body of an Issue, rendered per the Playbook template (context, optional file hints, AC, tests, branch) | Cadenza (LLM) | — |
| **Issue** | A work item in the tracker, created from an approved Action Item | Linear (C3) | — |
| **Definition of Ready (DoR)** | Playbook checklist an Issue Brief must pass before it can be delegated to a Coding Agent | Playbook | — |
| **Capacity** | Two distinct computations under one name: for a Member, available working hours minus calendar events; for the Coding Agent, `min(parallel-session limit, the Member's daily review capacity)` — not an hours figure | Calendar + Cadenza settings | per day / per week |
| **Review Capacity** | How many agent PRs a Member can review per day; caps agent throughput | Cadenza settings | per day |
| **Delegation** | Assigning a Ready Issue to a Coding Agent in Linear — automatic for internal Issues within capacity, proposed otherwise | Linear | — |
| **Review Gate** | The required condition before merge: human approval, or CI green + agent-reviewer approval, per Playbook | GitHub (C7) | — |
| **Outbound Message** | Any client-facing artifact (Meeting Summary, Client Question batch, Progress Report) — always approval-gated, delivered as a Gmail draft or sent directly after approval | Cadenza | — |
| **Commitment** (v2) | A Decision or Action Item tracked across meetings until fulfilled (linked Issue done / question answered) | Cadenza (project memory) | — |
| **Stale Commitment** (v2) | A Commitment with no fulfilment after the Project's staleness threshold | Cadenza | threshold per Project (Q-NB5) |

#### Checklist
- [x] Every domain term defined once
- [x] Same word = same meaning across all sections — re-checked after all Q-answers; re-verify at the challenger gate
- [x] Source of data specified per term; period for time-windowed terms

### 1.4 Domain Model

> Scope confirmed by Q9: **Cadenza owns a Postgres store** for everything below; Linear is the
> system of record for Issues only (Cadenza holds a thin mirror: id, status, assignee, PR link).
> v2 entities (Commitment, Stale Commitment) are modeled now because WF7 references them, but are
> out of MVP scope per §3.

#### Aggregates

**Workspace**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| name | text | no | yes | |
| plan | select(self_host, hosted) | no | yes | |
| default_language | select(pl, en, auto) | no | yes | drives extraction prompt + client-draft language (Q6) |
| auto_mode_enabled | boolean | no | yes | default `false`; workspace-level kill switch, overridden per-Project via `Project.auto_mode_enabled` |
| consent_silence_policy | select(implied_consent, host_only, require_all) | no | yes | default and **confirmed** `implied_consent` (Q15); drives `Meeting.consent_outcome` derivation — kept as a setting, not hard-coded, in case a future Project/jurisdiction needs a stricter policy. **Note (added while writing the Meeting Capture & Consent feature spec):** `host_only` and `require_all` describe policies, not mechanisms — they stay meaningful only once an actual per-participant response channel exists to evaluate them against (none does today, per `RecordingConsent`'s redesign below); until then, `implied_consent` is the only value MVP can actually operate |
| default_unestimated_issue_hours | float | no | yes | default 2.0 — fallback used in `CapacityPlan.committed_hours` when `Issue.estimate_hours` is unset |
| transcript_quality_min_coverage_pct | float | no | yes | default 70.0 — the threshold `Transcript.quality_flag` is computed against (challenger finding #2: this field was missing, referenced by prose with nowhere to live) |
| agent_reviewer_capability_enabled | boolean | no | yes | default `false` — see `Playbook.review_gate_rule` invariant (challenger finding #4) |
| meeting_unassigned_grace_minutes | integer | no | yes | default 10 — how long past `scheduled_start` an unassigned Meeting is still joinable if assigned late, before WF1 gives up (challenger finding #3) |
| retention_days_transcripts | integer | no | yes | default 90 (Q-NB5) |
| retention_days_recordings | integer | no | yes | default 0 — raw audio discarded once Transcript is `ready` (data minimization) |
| gmail_bounce_watch_history_id | text | no | no | **added by Client Communications Loop (F7):** last processed Gmail `historyId` for the bounce-detection pipeline; `null` until this Workspace's first `direct_send` |
| gmail_bounce_watch_expires_at | datetime | no | no | **added by Client Communications Loop (F7):** Gmail's own `users.watch` expiration (≤ 7 days out); a daily job renews it before this lapses. **v2 constraint, not built around (F7's own review, Low):** one `historyId`/`expires_at` pair per Workspace assumes one Gmail mailbox per Workspace, true for MVP's single-owner scope (Q5) — a future multi-Member Workspace with per-Member mailboxes would need this re-scoped to `Member`, same category of forward-looking gap as Q-NB7 |
| created_at | datetime | no | yes (system) | |

**Member**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| workspace_id | relation→Workspace | no | yes | |
| name | text | no | yes | |
| email | text | no | yes | unique within Workspace |
| role | select(owner, developer) | no | yes | |
| calendar_connection_id | relation→CalendarConnection | no | no | null until Google Calendar is connected |
| working_hours | json (per-weekday start/end) | no | yes | feeds Capacity (Q2) |
| tracker_user_id | text (Linear user id) | no | yes | required before the Member can be an Issue assignee or reviewer |
| daily_review_capacity | integer | no | yes | PRs/day this Member can review; bounds agent throughput (Q2); set to 0 for an explicit "away" override (WF4 edge case 4) |
| project_scope | relation→Project | yes | no | only meaningful when `role = developer` (v2 team growth, §2); `owner` implicitly scopes to every Project and leaves this empty — added so the §2 claim "developer → assigned Projects" has a field to back it (Phase-1 challenger WARNING) |
| active | boolean | no | yes | default `true` |

**Project**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| workspace_id | relation→Workspace | no | yes | |
| client_id | relation→Client | no | no | null for internal projects |
| name | text | no | yes | |
| tracker_project_id | text (Linear project id) | no | yes | |
| playbook_id | relation→Playbook | no | yes | |
| brief_repo_context_enabled | boolean | no | yes | default `false` — opt-in per Project (Q13); gates **only** whether Cadenza reads repo content to populate `IssueBrief.files_hint`. Renamed from `repo_access_enabled` (challenger finding #4) to separate this from the agent's own repo/git access, which is a Cyrus/Linear configuration concern, not a Cadenza field |
| repo_url | text | no | conditional | required if `brief_repo_context_enabled = true` |
| coding_agent_provisioned | boolean | no | yes | default `false`; set once Cyrus is actually wired up to this Project's repo (branch push, PR open). **Hard precondition for delegation** — see invariants |
| auto_mode_enabled | boolean | no | yes | default inherits `Workspace.auto_mode_enabled`; can be disabled per Project, never used to auto-approve a client-facing item regardless of value (enforced by the `is_client_facing` invariant below, not by this flag) |
| coding_agent_parallel_limit | integer | no | yes | default 1 (MVP: 1 human + 1 agent) |
| status | select(active, paused, archived) | no | yes | |

**Client**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| workspace_id | relation→Workspace | no | yes | |
| name | text | no | yes | |

**ClientContact**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| client_id | relation→Client | no | yes | |
| name | text | no | yes | |
| email | text | no | conditional | required unless `provisional = true`; unique within Client when set; also used by Speaker Mapping |
| provisional | boolean | no | yes | default `false`; `true` for a stub auto-created on first-seen-speaker (finding #10) until a human confirms/merges it with a real Client Contact or discards it |

**Meeting**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| project_id | relation→Project | no | conditional | **required only once `assignment_status = assigned`** (added at the Phase 1/WF1 gate — a calendar event arrives before Cadenza knows which Project it belongs to; see `assignment_status` below) |
| assignment_status | select(unassigned, assigned, ignored) | no | yes (system) | default `unassigned`; the bot never joins a Meeting that isn't `assigned` before `scheduled_start` (WF1) |
| calendar_event_id | text | no | yes | |
| platform | select(google_meet) | no | yes | MVP: Meet only; Teams/Zoom are v2 enum additions |
| scheduled_start / scheduled_end | datetime | no | yes | |
| ended_at | datetime | no | no | null until the meeting ends |
| join_url | text | no | no | absent for a non-Meet / phone-dial-in event — such a Meeting is created anyway (so it isn't silently invisible) but can only ever resolve via the manual-upload fallback |
| bot_status | select(scheduled, joining, in_lobby, recording, not_captured, completed, manual_upload) | no | yes (system) | |
| not_captured_reason | select(lobby_timeout, policy_rejected, consent_refused_discarded, technical_error, event_cancelled, unassigned_at_start) | no | conditional | required if `bot_status = not_captured`. `unassigned_at_start` added in Phase 1 (WF1 edge case 6 — a true dead end the Phase-1 challenger caught: a Meeting left `unassigned` past its grace window must land here, not nowhere) |
| consent_outcome | select(proceeding, refused_discarded) | no | yes (system) | **derived**, not stored independently of its inputs: `refused_discarded` when the Meeting's `RecordingConsent.objection_reported = true` (Q11). Otherwise `proceeding`, per the confirmed `Workspace.consent_silence_policy = implied_consent` (Q15) — no response at all is treated as consenting, given the Member's own verbal disclosure at join (**re-derived from a Member-reported objection, not an automated per-participant signal — redesigned while writing the Meeting Capture & Consent feature spec after grounding confirmed Vexa exposes no such signal**) |
| language_hint | select(pl, en, mixed) | no | no | |

**RecordingConsent**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| meeting_id | relation→Meeting | no | yes, **unique** | **one row per Meeting, not per participant** — redesigned while writing the Meeting Capture & Consent feature spec: Vexa exposes no per-participant response channel to populate a multi-row structure from (no chat-send, no TTS, no participant-event stream in its open-core docs), so there is nothing to record per participant. What survives is the Member's own report |
| announcement_method | select(member_verbal) | no | yes (system) | single value in MVP — the Member discloses recording themselves; kept as an enum (not a boolean) so a future bot-native announcement capability, if Vexa ever ships one, is an added value, not a schema change |
| objection_reported | boolean | no | yes (system) | default `false`; set `true` only by the Member's own "discard this meeting" action |
| objection_reported_by | relation→Member | no | conditional | required when `objection_reported = true` — always the Member present in the meeting, since no other identity can report this |
| objection_reported_at | datetime | no | conditional | required when `objection_reported = true` |
| objection_note | text | no | no | optional free-text context (e.g. "participant X objected verbally") — never required, since the Member may not have captured who/what precisely |

**Transcript**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| meeting_id | relation→Meeting | no | yes | unique — one Transcript per Meeting |
| provider | select(vexa, manual_upload) | no | yes | `attendee` added when its adapter ships |
| status | select(processing, ready, failed) | no | yes (system) | |
| quality_flag | select(ok, low_confidence) | no | yes (system) | `low_confidence` when covered duration < a configured % of the Meeting's actual duration (e.g. a mid-meeting disconnect, WF1 edge case 4) — the Transcript still reaches `ready` and items still extract from it, but the Approval Queue UI must show a visible "partial transcript" warning rather than presenting it as complete |

**Segment**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| transcript_id | relation→Transcript | no | yes | |
| speaker_label | text | no | yes | raw label from the bot or upload metadata |
| resolved_speaker_id | relation→Member \| ClientContact | no | no | set once Speaker Mapping resolves it |
| start_offset_ms / end_offset_ms | integer | no | yes | |
| text | text | no | yes | |

**SpeakerMapping**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| workspace_id | relation→Workspace | no | yes | |
| speaker_signature | text | no | yes | normalized display name + calendar e-mail (Q4) — **not** a voiceprint |
| signature_confidence | select(email_matched, name_only) | no | yes (system) | `name_only` when no calendar e-mail is available (e.g. phone dial-in). A `name_only` mapping is **never auto-reused** across meetings — a human re-confirms it every time, to bound the collision risk of two different people sharing a common display name |
| resolves_to_type | select(member, client_contact, provisional_contact) | no | yes | `provisional_contact` is the first-encounter case (finding #10) — see Provisional Contact in §1.3 |
| resolves_to_id | relation→Member \| ClientContact | no | yes | |
| confirmed_by | relation→Member | no | yes | the human who confirmed this mapping once |
| confirmed_at | datetime | no | yes (system) | |

**ExtractionRun**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| meeting_id | relation→Meeting | no | yes | |
| llm_provider / llm_model | text | no | yes | C6 |
| status | select(running, completed, failed) | no | yes (system) | |
| started_at / completed_at | datetime | no | system | |

**ExtractedItem** (base fields shared by all four kinds)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| extraction_run_id | relation→ExtractionRun | no | yes | |
| project_id | relation→Project | no | yes | denormalized for queries |
| kind | select(decision, action_item, client_question, risk) | no | yes | |
| summary_text | text | no | yes | editable by a Member during edit-and-approve |
| llm_original_summary_text | text | no | yes (system) | **added while drafting Phase 2 user stories (US-2.1):** immutable snapshot of the LLM's original wording at creation, kept for audit even after a human edits `summary_text` — without it, an `edited_approved` item would lose any trace of what the model actually said |
| evidence_segment_ids | relation→Segment | yes | yes, min 1 | **hard invariant (X4):** no item without Evidence reaches the queue |
| confidence | float (0–1) | no | no | |
| status | select(pending_approval, approved, edited_approved, rejected, merged_into_existing) | no | yes (system) | |
| merged_into_item_id | relation→ExtractedItem | no | conditional | required when `status = merged_into_existing`; MVP scope is **intra-run/intra-queue duplicate merging only** (e.g. the same decision restated twice in one meeting) — cross-meeting merging is the v2 `Commitment` concept, a different mechanism |
| approval_mode | select(manual, auto) | no | yes (system) | `auto` only possible when `kind = action_item` and `is_client_facing = false` |
| approved_by | relation→Member | no | conditional | required when `approval_mode = manual`; always `null` when `approval_mode = auto` (no human acted) |
| approved_at | datetime | no | conditional | set either by the approving Member (`manual`) or by the system at the moment the auto-approval rule evaluated true (`auto`) |

**ActionItem** (kind-specific extension of ExtractedItem)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| owner_member_id | relation→Member | no | no | null until Speaker Mapping + assignment resolve it |
| owner_resolution_status | select(resolved, unowned) | no | yes (system) | `unowned` routes to the Unowned Queue (X3) |
| is_client_facing | boolean | no | yes (system, human-editable) | **source of truth (finding #5):** the LLM proposes this at extraction, defaulting to `true` whenever ambiguous (conservative — never silently internal). A human may flip `true → false` during approval; the system never flips `false → true` on its own. The auto-approval invariant re-reads this field at approval time, so a human correction is always honored before any auto-approval could fire |
| resulting_issue_id | relation→Issue | no | no | set by WF3 once an Issue is created |

**ClientQuestion** (kind-specific extension)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| client_contact_id | relation→ClientContact | no | no | null until resolved |
| answer_status | select(unanswered, answered) | no | yes (system) | minimal MVP tracking confirmed in Q12(ii). **Set manually** by a Member who reads the client's e-mail reply and marks the specific question answered in the approval UI — a batched `client_questions_batch` message's reply cannot be auto-threaded to one of several bundled questions (finding #7), so automatic reply-parsing is out of MVP scope, not assumed |
| answered_at | datetime | no | no | set when a Member marks it answered |
| sla_hours | integer | no | yes | default 48 (feeds K4) |

**Risk** (kind-specific extension)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| severity | select(low, medium, high) | no | yes | |

**Decision** (kind-specific extension)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| spawned_action_item_ids | relation→ActionItem | yes | no | forward link when a Decision produces follow-up Action Items |

**Playbook**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| workspace_id | relation→Workspace | no | yes | |
| source | select(repo_file, workspace_setting) | no | yes | location model — Q-NB4 |
| dor_checklist | text | yes | yes | ordered list of DoR checks |
| issue_brief_template | text | no | yes | |
| branch_naming_pattern | text | no | yes | e.g. `{issue_id}-{slug}` |
| review_gate_rule | select(human_approval, ci_plus_agent_reviewer) | no | yes | records **which** rule applies; enforcement itself is external (GitHub branch protection configured per this rule, read via C7) — Cadenza observes the resulting status, it does not block the merge itself. **Domain-level guard (challenger finding #4, not just a UI nicety):** `ci_plus_agent_reviewer` can only be persisted when `Workspace.agent_reviewer_capability_enabled = true`; any write attempting to set it otherwise (UI, API, import, admin tooling) is rejected by the domain layer itself, not merely hidden in one UI |

**IssueBrief**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| action_item_id | relation→ActionItem | no | yes | unique |
| playbook_id | relation→Playbook | no | yes | |
| title | text | no | yes | |
| context_md | text | no | yes | |
| files_hint | text | yes | no | only populated when `Project.brief_repo_context_enabled = true` (Q13) |
| acceptance_criteria | text | yes | yes, min 1 | |
| test_plan | text | no | yes | |
| branch_name | text | no | yes | |
| dor_status | select(draft, ready, rejected) | no | yes (system) | |
| dor_checklist_results | json | no | yes (system) | pass/fail per Playbook DoR item |
| tracker_sync_status | select(not_applicable, pending, failed) | no | yes (system) | default `not_applicable`; set to `pending`/`failed` when `dor_status = ready` but Linear issue-creation hasn't succeeded yet (WF3 edge case 5) — distinguishes "ready, Issue exists" from "ready, still stuck trying to create the Issue," so a stalled brief doesn't look identical to a normal ready one |

**Issue** (thin mirror of the Linear issue)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| tracker_issue_id | text | no | yes | Linear's id — immutable, primary key |
| project_id | relation→Project | no | yes | |
| issue_brief_id | relation→IssueBrief | no | yes | unique |
| tracker_status | text | no | yes (system) | mirrors Linear's workflow state via webhook |
| assignee_type | select(member, coding_agent) | no | no | null while `delegation_blocked_reason ≠ none`; `coding_agent` is only legal when the Issue's `Project.coding_agent_provisioned = true` (invariant) |
| assignee_id | text | no | conditional | required once `assignee_type` is set |
| delegation_blocked_reason | select(none, over_capacity, dor_not_ready, owner_unresolved, agent_not_provisioned, pending_manual_review, delegation_write_failed) | no | yes (system) | **moved here from `CapacityPlan`** (challenger finding #1) — per-Issue, so two Issues blocked for different reasons in the same period are both representable. `dor_not_ready`/`owner_unresolved` cover a Member or the Playbook changing *after* approval, invalidating a previously-resolved owner or DoR state before delegation actually runs — not dead values. `agent_not_provisioned` renamed from `repo_not_provisioned` (it tracked `Project.coding_agent_provisioned`, not repo access — the old name conflated two different "repo" concepts, see `brief_repo_context_enabled`). `pending_manual_review` = the Issue is client-facing (never auto-delegated) and is sitting in the Member's "needs your call" queue — see the **Needs-Your-Call Queue** glossary entry added in §1.3. `delegation_write_failed` **added by Capacity-Aware Auto-Delegation (F6), at its own review**: the one transient value — the gate passed but the Linear assignment mutation itself errored (timeout/rate-limit/auth), surfaced in Needs Your Call with a manual retry, never conflated with the gate's own block reasons |
| estimate_hours | float | no | no | mirrored from Linear's estimate field via webhook when the Member sets one there; used by `CapacityPlan.committed_hours` — falls back to `Workspace.default_unestimated_issue_hours` when unset |
| delegated_at | datetime | no | no | |
| pr_url | text | no | no | set once Linear↔GitHub links a PR (`PROpened` event) |
| closed_at | datetime | no | no | system-set on merge (`PRMerged` event) |

**CapacityPlan** — persisted snapshot (challenger finding #2: previously ambiguous; now
explicitly a stored row, recomputed each scheduling pass, kept for audit/debugging of "why wasn't
this delegated")

> **MVP vs. v2 scope (architect checkpoint #1 — right-sized, not cut):** WF4's actual MVP gate —
> "is an internal, DoR-ready Issue eligible for auto-delegation right now?" — only needs
> `agent_slot_limit`, itself already a pair of **counts** (`min(parallel_limit,
> daily_review_capacity)`), compared against the count of currently open Issues delegated to the
> agent. None of that requires `available_hours`/`committed_hours` (Member calendar-hour math,
> `Issue.estimate_hours` summation) — those fields matter for **prioritizing and balancing human-
> assigned work across multiple developers**, which doesn't exist until the `developer` role ships
> (v2, §2). Q2's confirmed capacity model (working hours − calendar events; Linear estimate →
> hours) is **not reversed** — it's still the model — but building it is **not required to ship
> MVP's auto-delegation gate**, so it's deferred to the `developer`/multi-human-scheduling phase
> rather than built on day one for an agent that only checks a count. See §4's re-scored gap.

| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| created_at | datetime | no | yes (system) | |
| subject_type | select(member, coding_agent) | no | yes | |
| subject_id | text | no | yes | |
| period_start / period_end | datetime | no | yes | |
| available_hours | float | no | no | Member only: working hours − calendar events (Q2a); `null` for `subject_type = coding_agent`. **v2 scope** (see note above) — not on MVP's critical path |
| committed_hours | float | no | yes (system) | sum of `Issue.estimate_hours` for delegated Issues (falls back to `Workspace.default_unestimated_issue_hours` per Issue when unset). **v2 scope** — not on MVP's critical path |
| agent_slot_limit | integer | no | no | Coding Agent only: `min(Project.coding_agent_parallel_limit, Member.daily_review_capacity)`. **MVP's actual gate** — a pair of counts, no calendar math needed |
| open_delegated_issue_count | integer | no | no | **Added at the checkpoint:** Coding Agent only — count of currently open Issues with `assignee_type = coding_agent` for this Project; compared directly against `agent_slot_limit` to decide `over_capacity`. This, not the hour fields, is what MVP's scheduler actually evaluates |

**Phase-1 correction (challenger finding, CRITICAL #1):** `delegation_blocked_reason` does **not**
belong on `CapacityPlan` — `CapacityPlan` is a per-subject (Member or Coding Agent), per-period
aggregate snapshot, but WF4 needs a per-*Issue* blocked reason (two Issues for the same agent in
the same period can be blocked for two different reasons; nothing on a single `CapacityPlan` row
could hold both). Moved to `Issue` below instead.

**OutboundMessage**
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| id | uuid | no | yes (system) | |
| project_id | relation→Project | no | yes | |
| kind | select(meeting_summary, client_questions_batch, progress_report) | no | yes | |
| channel | select(gmail_draft, direct_send) | no | yes | Q14 — draft is the default, direct-send is opt-in per message or per Project |
| recipient_contact_ids | relation→ClientContact | yes | yes, min 1 | **invariant:** every recipient must have `provisional = false` (i.e. a real e-mail) — WF6 edge case 5; creation is rejected otherwise, not silently skipped |
| subject / body_md | text | no | yes | |
| source_item_ids | relation→ExtractedItem | yes | yes, min 1 | traceability — what this message summarizes |
| status | select(pending_approval, approved_drafted, approved_sent, approved_delivery_failed, rejected) | no | yes (system) | **always** gated — channel never bypasses approval (X4). `approved_delivery_failed` **added by Client Communications Loop (F7), resolving Q-NB10**: the `drafts.create`/`messages.send` call itself failing (OAuth expired, quota, outage) has no other value to land in — `approved_sent` literally means sent, so it can't double as a failure state |
| approved_by | relation→Member | no | conditional | |
| sent_at | datetime | no | no | |
| delivery_status | select(n_a, sent, bounced, failed) | no | yes (system) | `n_a` for `channel = gmail_draft` (the Member's own mailbox is the delivery proof); for `channel = direct_send`, mirrors C8's send response/bounce signal — WF6 edge case 2: a direct-sent message must never look "delivered" when it bounced. **`failed` kept for schema compatibility but unused by F7** — superseded by `status = approved_delivery_failed` above, which covers the same case more precisely (at the point of failure, no "delivery" happened to have a status) |
| channel_message_id | text | no | no | **added by Client Communications Loop (F7), at its own review:** Gmail's own assigned id for a successfully sent/drafted e-mail, captured from the `messages.send`/`drafts.create` response. Backs both the send-idempotency guard (detecting an already-succeeded send before any retry) and the bounce-detection pipeline's DSN correlation — neither had anything to anchor to before this field existed. `null` until a successful send/draft |

**Commitment** (v2 — modeled now, not built in MVP)
| Field | Type | Multi | Required | Notes |
|-------|------|-------|----------|-------|
| source_kind | select(decision, action_item) | no | yes | |
| source_item_id | relation→ExtractedItem | no | yes | |
| project_id | relation→Project | no | yes | |
| fulfilled | boolean | no | yes (system) | true when linked Issue is Done or ClientQuestion is answered |
| stale_threshold_days | integer | no | yes | default per Workspace (Q-NB5) |
| last_mentioned_meeting_ids | relation→Meeting | yes | no | every meeting that re-raised it |

#### Domain invariants

**Creation-time (always true when the record is created, enforced before it exists):**
- An `ExtractedItem` with zero `evidence_segment_ids` is never created (X4) — the LLM extraction
  step discards unsupported candidates before they reach the Approval Queue.
- An `ExtractedItem.status = merged_into_existing` always carries a `merged_into_item_id`, and
  that target always shares the same `extraction_run_id` as the merged item (Phase-1 challenger
  WARNING: the "intra-run only" scoping in §1.3/WF2 was prose without a schema guard — a
  cross-run merge would let a merged-away item's never-created Commitment (v2) dangle).
- A `ClientContact.provisional = false` always has an `email`.

**Ongoing (must hold at every point in the lifecycle, with one documented, deliberate exception):**
- `approval_mode = auto` is only legal when `kind = action_item` and `is_client_facing = false`.
  No `OutboundMessage` is ever auto-approved, regardless of Auto Mode.
- A `Meeting` with `consent_outcome = refused_discarded` has no `Transcript`, no `Segment`, and no
  `ExtractionRun` — the cascade stops at the Meeting record (X1/X4: nothing extracted from audio
  that should not have been kept).
- An `ActionItem` cannot be delegated (`Issue.delegated_at` set) while `owner_resolution_status =
  unowned`, while its `IssueBrief.dor_status ≠ ready`, or — **new** (finding #4) — while
  `assignee_type = coding_agent` and the Issue's `Project.coding_agent_provisioned = false`.
- `Project.brief_repo_context_enabled = false` ⇒ `IssueBrief.files_hint` is always empty — the
  LLM is never given repo contents to hint from when the Project opted out (Q13).
- **Documented exception:** the retention cascade (X1) deliberately voids the Evidence invariant
  after `retention_days_transcripts` — a Segment a surviving `ExtractedItem` once cited can be
  hard-deleted, leaving `evidence_segment_ids` pointing at nothing. This is intentional (GDPR
  deletion wins over domain-model purity) and is the **only** sanctioned case where Evidence can
  go stale; it must never happen for any other reason.

#### Domain events (what other parts of the system react to)

| Event | Raised when | Reacted to by |
|-------|------------|---------------|
| `MeetingDiscarded` | `consent_outcome` resolves to `refused_discarded` | Audit log entry (GDPR-sensitive deletion, must be traceable even though no data survives it) |
| `TranscriptRetentionExpired` | A scheduled sweep finds a `Transcript` past its Workspace's `retention_days_transcripts` | Runs the **same** Evidence-cascade deletion as `MeetingDiscarded` (hard-deletes the Transcript/Segments), triggers the already-documented "sanctioned exception" to the Evidence invariant for any surviving `ExtractedItem` that cited it, and writes the same kind of audit log entry — **added at the Phase 4 challenger gate (CRITICAL #1):** the time-based retention invariant was fully specified in the domain model's "documented exception" since Phase 0, but had no triggering event, no gap-matrix line, and no story until this gate caught that the actual scheduled sweep was never costed |
| `BotLobbyTimeout` | Bot stays in a Teams/Meet lobby past the configured wait (X2) | Notifies the Member to admit manually or triggers the manual-upload fallback |
| `MeetingAssignmentTimedOut` | A Meeting is still `assignment_status = unassigned` at `scheduled_start + meeting_unassigned_grace_minutes` | Sets `bot_status = not_captured`, `not_captured_reason = unassigned_at_start`; notifies the Member — closes WF1's dead end (Phase-1 challenger CRITICAL #3) |
| `MeetingRescheduled` | The calendar reports a changed `scheduled_start`/`scheduled_end` while `bot_status = scheduled` | Updates the Meeting row in place; the unassigned-grace window re-anchors to the new time (WF1 edge case 7) |
| `MeetingCaptured` | Transcript reaches `status = ready` | Extraction kicks off an `ExtractionRun` |
| `ExtractionRunCompleted` | `ExtractionRun.status = completed` | Auto-drafts a `meeting_summary` `OutboundMessage` (finding #8); notifies the Member that items are waiting in the Approval Queue — the notification channel is a Phase 1 UI decision, but the event itself is not optional given K1's ≤ 1 h target (finding #9) |
| `ItemApproved` | An `ExtractedItem.status` becomes `approved` / `edited_approved` | WF3 (Action Item → Issue Brief) for `action_item`; nothing further for `decision`/`risk`; WF6 batches `client_question` |
| `IssueReady` | `IssueBrief.dor_status` becomes `ready` **AND** the Issue has actually, successfully been created in Linear (`Issue.tracker_issue_id` assigned, `IssueBrief.tracker_sync_status ≠ pending/failed`) | Scheduler (WF4) considers it for delegation. **Fixed while drafting Phase 2 user stories (US-4.1):** the original definition fired on `dor_status = ready` alone — if Linear creation then failed or was still pending (`tracker_sync_status`), WF4 could try to auto-delegate an Issue that doesn't exist yet. The two conditions are now explicitly conjoined |
| `IssueDelegated` | `Issue.delegated_at` is set | CapacityPlan recomputation |
| `PROpened` | GitHub reports a new PR linked via Linear↔GitHub (C4) | WF5 starts watching the Review Gate for this Issue. Only the **first** `PROpened` for a given Issue sets `pr_url`; a second PR on the same Issue is flagged as a conflict for human resolution (WF5 edge case 5), never silently overwritten |
| `PRMerged` | GitHub reports a merge on a linked PR | WF5 closes the `Issue`; marks the source `Commitment` fulfilled (v2); frees the agent's `CapacityPlan` slot for WF4's next scheduling pass |
| `PRClosedWithoutMerge` | GitHub reports a linked PR closed without merging (abandoned/superseded) | Re-queues the Issue for WF4 re-delegation (clearing `delegation_blocked_reason`) and frees the agent's `CapacityPlan` slot, same as `PRMerged` — **added during WF5 drafting**: without this, an abandoned PR leaves its Issue in permanent, unnoticed limbo |
| `ClientQuestionAnswered` | A Member manually sets `answer_status = answered` | K4 computation; marks the `Commitment` fulfilled (v2) |
| `ClientQuestionReopened` | A Member manually reverts `answer_status` back to `unanswered` (correcting a mistake, US-6.2) | Clears `answered_at`; **added at the Phase 2 challenger gate (CRITICAL #1):** without this, K4 (which must be computed live from current `answer_status`/`answered_at`, never from an append-only answered-count) and the v2 `Commitment.fulfilled` flag would stay stale after a correction. In MVP only K4 is actually live; `Commitment` isn't built yet so there is nothing to un-fulfill today — this is recorded so v2's WF7 implementation starts from a correct event, not a gap discovered later |
| `OutboundMessageSent` | `OutboundMessage.status` becomes `approved_sent` | Starts the K4 SLA clock (`sent_at`). **Corrected while writing Client Communications Loop (F7):** the "(either channel)" parenthetical was stale — only `channel = direct_send` ever reaches `approved_sent`; `gmail_draft` reaches the distinct `approved_drafted` instead, since Cadenza never confirms the Member's own send |

`progress_report` `OutboundMessage`s have no triggering event in MVP — they are manually
initiated on demand by a Member (owner). A scheduled/periodic digest is v2.

#### Carried to Phase 1 (anti-corruption-layer edge cases) — resolution status

- Linear webhook delivery is at-least-once and may arrive out of order; `Issue.tracker_status`
  updates must be idempotent (last-write-wins by webhook timestamp, not arrival order). **Still
  open** — a genuine engineering requirement for the Phase-3 webhook-handler build, not a domain
  decision; referenced again in WF5's platform-readiness row.
- A `Meeting`'s calendar event can be rescheduled or cancelled after the Meeting row already
  exists — **resolved in Phase 1:** see WF1 edge case 7, `MeetingRescheduled` (§1.4 events).
- A Vexa transcript can come back partial or garbled — **resolved in Phase 1:** `Transcript.
  quality_flag` (§1.4) + WF1 edge case 4 + WF2 edge case 1 (surfaced in the Approval Queue, not
  silently treated as complete).

**Flagged for the architect checkpoint (§4), not decided here:**
- `ActionItem` → `IssueBrief` → `Issue` is three aggregate roots that only ever move together in
  lockstep, guarded by one shared invariant — worth asking at the checkpoint whether this should
  collapse into fewer aggregates, or whether the 1:1:1 split earns its keep (e.g. if `IssueBrief`
  needs an independent edit/re-draft lifecycle before `Issue` creation).
- `Commitment.fulfilled` (v2) has no defined path for a `Decision` that spawns zero or several
  `ActionItem`s — logged as **Q-NB6** (§10), to be answered when WF7 is actually scoped, not now.

#### Checklist
- [x] Domain entities identified with clear ownership
- [x] Domain rules documented — invariants, constraints, calculations
- [x] Access control rules documented — see §2
- [x] Data ownership per entity — system vs. human is marked per field above
- [x] Entity fields defined precisely — key, type, multi-value, required, per field

---

## 2. Identity Model `PM`

> Internal surface = the Cadenza web UI (approval queue, scheduler view, settings). Single-user
> in MVP (Q5) but the data model already has Workspace/Member so growing to a team is config, not
> a rebuild.

| Persona | Role key | Identity | Org scope | Sees | Does |
|---------|----------|----------|-----------|------|------|
| Agency owner / team lead | `owner` | internal | own Workspace, all Projects | Everything incl. integrations, Auto Mode, retention | Configures, approves, sends Outbound Messages |
| Developer (v2 team growth) | `developer` | internal | assigned Projects | Approval Queue for own Projects, own capacity | Approves internal items, reviews agent PRs |
| Coding Agent | — (tracker assignee, not a Cadenza identity) | non-human, lives in Linear | Projects it is enabled on | Issues delegated to it | Implements, opens PRs |
| Client Contact | — | external, **no Cadenza account** | one Client | Only approved Outbound Messages (e-mail) | Replies by e-mail; in MVP a Member reads the reply and manually marks the relevant `ClientQuestion` as answered (a batched message can't be auto-disambiguated to one of several bundled questions — see §1.4 ClientQuestion) |
| Meeting participant (non-Member, non-Client-Contact) | — | none | one Meeting | Bot's consent announcement | Grants / refuses / ignores the recording announcement |

**Portal decision:** NOT USED — single internal surface (Cadenza web UI); Client Contacts are
e-mail-only in MVP and v2. No second identity system is introduced.

**Decision log:**
- **Owner/Developer → internal, same surface.** Both need the rich approval-queue and scheduler
  tooling; no reason for two surfaces. MVP ships `owner` only; `developer` role is defined now so
  team growth (post-MVP) is a role assignment, not a new identity model.
- **Coding Agent → not a Cadenza identity at all.** It is addressed purely through Linear's
  assignee mechanism (C3/C5); Cadenza never authenticates it directly. Rejected alternative: a
  first-class "Agent" persona in Cadenza's own auth — rejected because delegation is already a
  Linear assignment, and a parallel identity would duplicate state Linear already owns.
  Reconsider only if a second tracker adapter (Jira) ever needs a tracker-agnostic Agent identity.
- **Client Contact → external, e-mail only, no account.** Confirmed Q14/Q8: the only inbound
  channel from a client is a reply to an Outbound Message. No portal, no login, so the external-
  surface decision tree is N/A this phase.

#### Checklist
- [x] Every persona has ONE identity type — internal (owner/developer), non-identity (Coding Agent, routed through Linear), or external/no-account (Client Contact, meeting participant)
- [x] Identity decision justified per persona
- [x] No persona has two accounts
- [x] Org scoping defined per role — single Workspace in MVP; Project-level scoping ready for `developer`
- [x] Portal decision justified — single-surface fact recorded, decision tree N/A
- [x] Single-surface shortcut applies — no Portal Pages subsection needed

---

## 3. Workflows `PM`

> 7 workflows, scoped by the confirmed MVP. Each carries a measurable ROI, explicit boundaries,
> edge cases with their handling, and a per-step platform-readiness row.

| WF | Name | Epics covered | MVP? | Ends with value | ROI (K-metric) |
|----|------|---------------|------|-----------------|-----------------|
| WF1 | Capture a meeting with consent | 1 | yes (Google Meet only; manual upload fallback) | Diarized transcript stored with a consent record | Feeds K1; removes manual note-taking |
| WF2 | Meeting → approved items | 2, 3 | yes | Approved Decisions / Action Items / Client Questions / Risks with Evidence | K1, K5, K6 |
| WF3 | Approved Action Item → Ready, agent-ready Issue | 4 | yes | Issue in Linear passing DoR | K1 |
| WF4 | Capacity-aware scheduling & auto-delegation | 5, 6 | yes (1 member + 1 agent) | Right Issues delegated now, rest queued with a reason | K2 |
| WF5 | PR loop to gated merge | 7 | yes (confirmed Q12i — config only) | Issue closed on merge behind a Review Gate | K2 |
| WF6 | Client loop (minimal) | 8 | yes (confirmed Q12ii — draft/direct-send + mark-answered) | Approved summary/questions sent; answers tracked minimally | K4, K3 |
| WF7 | Project memory & stale commitments | 9 | v2 (written at the same rigor, intentionally short — see note) | Stale Commitments surfaced before the client notices | not yet defined — depends on Q-NB6 |

A note discovered while drafting WF1: the domain model (§1.4) did not say **how a calendar event
becomes associated with a Project** — fixed now, not deferred: `Meeting.assignment_status`
(`unassigned → assigned → ignored`) was added to §1.4, and WF1's journey below starts there.

---

### WF1: Capture a meeting with consent

**Journey:** A calendar event with a Google Meet link appears in a Member's connected calendar →
a `Meeting` row is created immediately with `assignment_status = unassigned` (so it's never
silently invisible, even if nothing ever gets automated from it) → the Member assigns it to a
Project (or marks it `ignored`) in the Cadenza UI before it starts → at `scheduled_start`, if
`assignment_status = assigned` and a Playbook exists for the Project, the bot joins via Vexa (C1)
with a clearly self-identifying display name (e.g. "Cadenza (recording)") — **this is the bot's
only confirmed passive notice capability** (§0 C1) — while Cadenza reminds the Member, before or
at join time, to verbally announce the recording themselves; recording proceeds by default
(implied consent, Q15) → if any participant objects during the meeting, the Member (who is
present) manually marks the Meeting discarded in Cadenza — **there is no automated per-participant
consent or refusal-detection capability to build on; this was assumed in the original scoping and
corrected while writing the Meeting Capture & Consent feature spec (`om-spec-writing`) after a
direct check of Vexa's open-core API docs found no chat-send, no TTS-speak (404 in open-core), and
no participant/chat event stream on Google Meet** — on an explicit discard the **entire** meeting's
audio is stopped and deleted per Q11 → otherwise, meeting ends, bot leaves → Vexa processes audio
into a diarized `Transcript` of `Segment`s → `Transcript.status = ready` → `MeetingCaptured` fires,
handing off to WF2. If automated capture isn't possible, a human uploads a **pre-transcribed text
file** as a fallback (optionally speaker-tagged) — right-sized at the architect checkpoint from a
full audio-upload-plus-diarization pipeline to a plain text parser against the existing
`Transcript`/`Segment` schema (`provider = manual_upload`); untagged or partially-tagged text
degrades gracefully into the existing Unowned Queue / `quality_flag = low_confidence` paths rather
than needing a second ASR vendor relationship — independently confirmed moot anyway, since Vexa's
own docs show it is live-join-only with no upload-transcription endpoint. Audio-upload diarization
is deferred to v2. This also produces a `Transcript` reaching the same `ready` state.

**ROI:** Removes manual note-taking entirely (today: typically one person's full attention for
the whole call) and is the entry point of K1 — the Meeting → Linear lead-time clock effectively
starts here. Target: every assigned meeting ≥ 15 min produces a ready Transcript within 5 minutes
of `ended_at`.

**Key personas:** Member (assigns the Meeting to a Project, may need to admit the bot from a
lobby, may upload manually); Meeting participants, internal and external (respond to the consent
announcement); the Bot (non-human, via `MeetingBotAdapter`/C1).

**Boundaries:**
- Starts when: a calendar event with a join URL enters a connected calendar — the `Meeting` row
  exists from this instant, `assignment_status = unassigned`. **Capture itself** (the bot actually
  joining) additionally requires `assignment_status = assigned` with a Project that has a
  configured Playbook, reached any time up to `scheduled_start + Workspace.
  meeting_unassigned_grace_minutes` (edge case 6, below — a genuine Phase-1 fix, not present
  before the challenger gate caught the gap)
- Ends when: `Transcript.status = ready` (success path) or the Meeting is definitively marked
  `not_captured` with a reason (failure path) — never silently in-between, and never left sitting
  past its grace window with no decision made either way
- NOT this workflow: extracting decisions/action items from the transcript (WF2); any
  client-facing-messaging consent (this is GDPR *recording* consent only)

**Edge cases:**
1. The host never starts the meeting, or it's cancelled after the bot was scheduled → bot waits
   until `scheduled_end` + a grace period, then gives up; `not_captured_reason = event_cancelled`.
   *Unhandled risk:* the bot occupies a Vexa slot indefinitely, blocking the next meeting's bot.
2. Bot is stuck in a lobby/waiting room (relevant now for any platform with an admit step, and
   fully exercised once Teams ships in v2) → `BotLobbyTimeout` fires after N minutes, notifying
   the Member to admit manually or switch to upload. *Unhandled risk:* silent zero-transcript
   outcome discovered only when the PM asks for a summary that never comes — directly threatens
   K1 with no visible alarm.
3. A participant objects to being recorded, at any point in the meeting (e.g. joins late and
   objects, or objects mid-meeting) → the Member, present in the meeting, manually marks it
   discarded in Cadenza — **this is a manual, owner-reported action, not an automated detection**
   (corrected while writing the Meeting Capture & Consent feature spec: Vexa's open-core docs
   document no chat-send, no TTS, and no participant/chat event stream to detect a refusal
   automatically on) → the **entire** meeting's audio is discarded per Q11, not just the
   post-objection portion → `MeetingDiscarded` fires (audit trail). *Unhandled risk, mitigated:*
   the team loses real progress captured before the objection; this is an accepted, intentional
   trade-off (Q11), but it must be visibly explained to the Member ("Meeting discarded: you marked
   consent refused at HH:MM"), never a silent disappearance. *Residual risk, not fully closed:* if
   the Member doesn't notice or act on a spoken objection in real time, nothing else in Cadenza
   will catch it — this is now an operational reliance on the Member, not a technical gap, and is
   the direct consequence of Vexa exposing no automated channel.
4. Vexa disconnects mid-meeting (network drop) → a transcript covering less than a configured
   percentage of the Meeting's actual duration is tagged `quality_flag = low_confidence` rather
   than presented as complete. *Unhandled risk:* items extracted from a transcript missing the
   meeting's second half look complete but silently omit the conclusion/decisions reached after
   the drop — the single most dangerous kind of silent data loss in this workflow.
5. No Meet join URL exists (phone dial-in, or a meeting scheduled on a platform Cadenza doesn't
   support yet) → the Meeting row still exists (created from the calendar event regardless of
   capturability) but is marked `not_captured` immediately, prompting manual upload. *Unhandled
   risk:* without the Meeting row existing up front, the meeting would vanish from the system
   entirely with no record to even notice it was missed.
6. **The Member never assigns the Meeting to a Project in time (a true dead end, fixed here —
   Phase-1 challenger CRITICAL #3).** A calendar event can sit `unassigned` right through
   `scheduled_start` with no bot activity, no notification, and previously no exit — contradicting
   WF1's own "never silently in-between" boundary. Fixed: the Meeting stays joinable for a grace
   window (`Workspace.meeting_unassigned_grace_minutes`, default 10) past `scheduled_start`; if it
   is still `unassigned` when that window closes, `MeetingAssignmentTimedOut` fires, `bot_status`
   becomes `not_captured` with the new reason `unassigned_at_start`, and the Member is notified —
   the same decisive, visible outcome every other edge case in this workflow gets, not a silent
   stall.
7. **The calendar event is rescheduled after the Meeting row already exists (also raised by the
   Phase-1 challenger — Phase 0 had flagged this as "carried to Phase 1," and cancellation alone
   doesn't cover it).** If `bot_status` is still `scheduled` (bot not yet joining), the calendar
   webhook updates `scheduled_start`/`scheduled_end` in place and `MeetingRescheduled` fires —
   no re-assignment needed, the grace window (edge case 6) re-anchors to the new time. If
   `bot_status` is already `joining`/`in_lobby`/`recording` when the reschedule/cancel notice
   arrives, it is treated exactly like edge case 1 (`not_captured_reason = event_cancelled`) —
   capture in flight is not silently abandoned either.

**Platform readiness:**

| Step | Capability | Gap? | Notes |
|------|-----------|------|-------|
| Calendar event detected | Google Calendar API (C2) | push vs. poll cadence unconfirmed | docs-only |
| Meeting → Project assignment | Cadenza UI + matching logic | new (small) | explicit human assignment, not ML classification — deliberately simple |
| Bot joins with a self-identifying name + Member reminder | Vexa `bot_name` config (C1) + Cadenza UI reminder | **resolved, re-scored down** — grounded while writing the Meeting Capture & Consent feature spec: Vexa's open-core docs confirm `bot_name` is a plain display-label config parameter (rung 2), and document no chat-send/TTS/announcement capability to build a real in-meeting notice on (TTS `speak` returns 404 in open-core; chat-send is "not implemented"). The announcement is now the **Member's own verbal disclosure**, prompted by a small Cadenza reminder — not a bot capability | grounded, no longer `docs-only` |
| Recording + diarized transcript | Vexa (C1) | none per vendor claim | docs-only |
| Discard-on-manual-objection cascade | Cadenza (hard delete, Member-triggered) | new (small, straightforward cascade) — **merged with the former "per-participant consent capture" row**: there is no automated detection to build, so this is purely the Member's manual "discard" action and its cascade, same cost as originally scoped for the cascade alone | |
| Manual upload fallback | New: text-file upload + parser against `Transcript`/`Segment` | small (right-sized at the architect checkpoint — see §4) | no external ASR dependency in MVP; audio-upload diarization deferred to v2 |

---

### WF2: Meeting → approved items

**Journey:** `MeetingCaptured` → if the `Transcript.quality_flag = low_confidence` (WF1 edge case
4), every item this run produces carries that warning forward into the Approval Queue — an
`ExtractionRun` starts → the LLM (C6) proposes `ExtractedItem`s
(Decisions, Action Items, Client Questions, Risks), each required to carry Evidence → Speaker
Mapping resolves each item's associated speaker to a Member or Client Contact where possible
(a never-seen speaker gets a `provisional_contact` stub) → `ExtractionRunCompleted` fires,
notifying the Member and auto-drafting a `meeting_summary` Outbound Message (feeds WF6) → items
land in the Approval Queue, partitioned into the Unowned Queue when owner/speaker is unresolved →
Member reviews each: approve / edit-and-approve / reject / merge-into-existing → an internal,
non-client-facing Action Item on an Auto-Mode Project may skip the manual step → approved items
hand off per kind: `action_item` → WF3, `client_question` → batched into WF6, `decision`/`risk`
→ terminal in MVP (v2: feed WF7).

**ROI:** Replaces re-watching the recording or re-reading notes (today: 30–60 min of triage) with
reviewing a pre-drafted, evidence-linked queue (target: 5–10 min). Drives K1's queue-to-approval
segment, K5 (approval acceptance rate, the hallucination-guardrail proxy), and K6 (unowned rate).

**Key personas:** Member (reviews, approves, resolves Unowned Queue items).

**Boundaries:**
- Starts when: `MeetingCaptured`
- Ends when: every `ExtractedItem` from the run reaches a terminal status — never silently
  dropped; a stale item stays visible in the queue, it is not auto-expired
- NOT this workflow: drafting the Issue Brief (WF3); client answer-tracking (WF6); the LLM
  prompt/model itself is an implementation detail behind C6, not specified here

**Edge cases:**
1. The `ExtractionRun` fails (LLM API error/timeout) → one automatic retry, then surfaced to the
   Member as "needs manual retry" — visibly distinct from "nothing worth extracting." *Unhandled
   risk:* a captured meeting silently produces zero items, indistinguishable from an uneventful
   meeting, and nobody notices anything is missing.
2. The LLM cites a real Segment that doesn't actually support its claim (structurally valid
   Evidence, semantically wrong) → the Member rejects it at review; sustained rejection for a
   kind is an operational signal to tune the prompt/Playbook, not a new mechanism. *Unhandled
   risk:* a time-pressured PM rubber-stamps the queue, defeating the whole guardrail — mitigated
   in §3.5 by always showing the Evidence snippet inline, never behind a click-through.
3. Two items from the same run restate the same decision → the Member marks the later one
   `merged_into_existing`, setting `merged_into_item_id`. *Unhandled risk:* duplicate Issues in
   WF3 confuse the agent and clutter the tracker.
4. An Action Item is both unowned and client-facing → blocked in the Unowned Queue regardless of
   Auto Mode (already true by the `is_client_facing` invariant) until a human assigns an owner.
   *Unhandled risk:* a client-facing commitment with no owner sits invisibly unapproved forever —
   the queue UI must flag "blocked: needs owner" distinctly from plain "pending review."
5. The Member doesn't open the queue for days → items accumulate with no auto-expiry (nothing
   is silently dropped, per the non-negotiable), but K1 quietly breaks. *Unhandled risk:* the
   headline KPI fails with no alarm — mitigated by age-sorting the queue and a backlog indicator
6. The source `Transcript.quality_flag = low_confidence` (**fixed here — this workflow is the
   surface Phase 0 explicitly assigned this responsibility to, and the first fix for it landed
   only in WF1/§1.4, not here**) → every item from this run shows a "partial transcript" banner in
   the Approval Queue, not just a flag buried in the Meeting record (§3.5 UI requirement, not a
   new workflow mechanism). *Unhandled risk:* without this explicit tie-back, a reader of WF2
   alone — which is where approval actually happens — would never know the warning exists at all,
   and approve a possibly-incomplete item exactly as confidently as a complete one.

**Platform readiness:**

| Step | Capability | Gap? | Notes |
|------|-----------|------|-------|
| Trigger extraction on capture | Cadenza (reacts to `MeetingCaptured`) | new (orchestration) | |
| LLM extraction call | C6 LLM adapter | new (prompting/parsing) + external (LLM cost) | |
| Speaker resolution | Cadenza Speaker Mapping | new | |
| Approval Queue UI | Cadenza web UI | new | see §3.5 |
| New-item notification | Cadenza (`ExtractionRunCompleted`) | new — notification channel TBD | in-app minimum; push/e-mail is a §3.5 UI decision |

---

### WF3: Approved Action Item → Ready, agent-ready Issue

**Journey:** `ItemApproved` (kind = `action_item`) → Cadenza drafts an `IssueBrief` via the LLM
against the Project's Playbook template (context, acceptance criteria, test plan, branch name;
file hints only if `brief_repo_context_enabled`) → the DoR checklist is evaluated → `dor_status =
ready` (proceeds) or `rejected` (returned to the Member to complete manually) → once ready, an
Issue is created in Linear (C3) mirroring the brief → **only once that creation actually
succeeds** (`tracker_sync_status` leaves `pending`/`failed`, fixed at the §1.4 events table during
Phase 2 story drafting — see US-4.1) → `IssueReady` fires, handing off to WF4.

**ROI:** Eliminates the ~10–20 min per task an owner/dev spends hand-writing an agent-ready
brief today; target: 0 minutes authored by a human, under 2 minutes spent reviewing a draft that
already passes DoR. Drives K1's final segment.

**Key personas:** Member (completes a rejected brief, reviews a ready one).

**Boundaries:**
- Starts when: an `ActionItem` reaches `approved`/`edited_approved`
- Ends when: the Issue exists in Linear with `dor_status = ready`, or the brief is rejected back
  to the Member
- NOT this workflow: scheduling/delegating the Issue (WF4); `decision`/`risk`/`client_question`
  kinds (handled in WF2/WF6)

**Edge cases:**
1. The Project has no configured Playbook yet → no brief can be drafted; the Action Item shows a
   `blocked: no Playbook` state. *Unhandled risk:* silent failure to create any Issue for a new
   Project, breaking onboarding — Project setup must require a Playbook before any Meeting can be
   `assigned` to it (ties back to WF1).
2. The DoR checklist fails (e.g. the LLM couldn't infer acceptance criteria) → `dor_status =
   rejected`, the Member edits/completes it manually and re-submits. *Unhandled risk, mitigated by
   an existing invariant:* a half-ready Issue must never reach WF4 delegation.
3. `brief_repo_context_enabled = true` but the repo is unreachable/private → file-hint generation
   fails but the brief still drafts without hints (degrades gracefully; DoR is never blocked on
   this one optional field). *Unhandled risk:* an orthogonal integration failure blocking all
   Issue creation.
4. A double-click/retry tries to create two `IssueBrief`s for one `ActionItem` → rejected by the
   `action_item_id` uniqueness invariant, not silently duplicated. *Unhandled risk:* duplicate
   Linear Issues, the agent picks up both, wasted work.
5. The Linear API is down/rate-limited at Issue-creation time → retried with backoff,
   `IssueBrief.tracker_sync_status = pending`, flipping to `failed` with a manual-retry affordance
   if retries exhaust (field added here — Phase-1 challenger WARNING: without it, a stuck brief
   was indistinguishable from a normal `ready` one). *Unhandled risk, now closed:* a ready brief
   silently never becoming a real Issue, breaking K1 with no visible cause.

**Platform readiness:**

| Step | Capability | Gap? | Notes |
|------|-----------|------|-------|
| Draft Issue Brief | C6 LLM + Playbook template | new | |
| Evaluate DoR | Cadenza checklist engine | new (small) | |
| Create Issue in Linear | C3 (issue-create mutation) | none — native API | docs-only |
| Repo file hints | native GitHub code-search API (not a bespoke heuristic — architect checkpoint) | new (small) + external | opt-in, Q13 |

---

### WF4: Capacity-aware scheduling & auto-delegation

**Journey:** `IssueReady` → the scheduler checks the agent's `open_delegated_issue_count` against
`agent_slot_limit` (`min(coding_agent_parallel_limit, daily_review_capacity)` — a pair of counts,
**right-sized at the architect checkpoint**: MVP's 1-human + 1-agent scope needs a concurrency
cap, not the full hour-based `CapacityPlan` engine; see §1.4's MVP-vs-v2 note) → if the Issue is
**internal** (its source `ActionItem.is_client_facing = false` — the same flag that gates
Auto-Mode approval, reused deliberately so "internal" means one thing everywhere; logged as
**Q-NB7** (§10)) AND the count check passes AND `Project.coding_agent_provisioned = true` →
auto-delegate (`assignee_type = coding_agent`) in Linear → `IssueDelegated` fires. Else: queued
with an explicit `delegation_blocked_reason`, proposed to the Member for a manual call.

**ROI:** Minimizes both agent idle time and review-queue pileup; target: the agent's parallel-
session slots stay utilized during working hours while open agent PRs never exceed the Member's
`daily_review_capacity`. Drives K2 (no-rework rate — a rushed review caused by an overloaded
reviewer is a leading cause of rework).

**Key personas:** Member (makes the manual call on proposed Issues, sets capacity/PTO); the
Coding Agent (receives the delegation).

**Boundaries:**
- Starts when: `IssueReady`
- Ends when: `Issue.delegated_at` is set (agent path) or the Issue appears in the Member's
  "needs your call" queue (proposed path) — a decision is always made, nothing is skipped
- NOT this workflow: implementing the Issue (the agent's own process, outside Cadenza); the PR
  review itself (WF5)

**Edge cases:**
1. The agent is already at `coding_agent_parallel_limit` → `delegation_blocked_reason =
   over_capacity`, re-evaluated when a slot frees (on `PRMerged`/closed). *Unhandled risk:* Issues
   silently never delegate, or the system over-delegates past what review capacity can absorb.
2. The Member's `daily_review_capacity` is already consumed by open agent PRs, even though a
   parallel-session slot is technically free → `agent_slot_limit = min(...)` of both already
   prevents over-delegation by design. *Unhandled risk if this min were missed:* an invisible
   review backlog undermines K2 because rushed reviews cause rework.
3. `Project.coding_agent_provisioned = false` (agent not yet wired up, e.g. mid-onboarding) →
   never auto-delegated, always proposed for manual (human) assignment. *Unhandled risk:* the
   scheduler delegates to an agent that can't actually act; the Issue sits assigned-but-stuck.
4. A Member goes on PTO → if `daily_review_capacity` isn't explicitly dropped to 0 (a
   Member-settable count, no new concept needed — this is the field MVP's gate actually reads,
   not `available_hours`), the scheduler keeps delegating while the only reviewer is away.
   *Unhandled risk:* the review backlog explodes silently over the absence — mitigated by
   exposing an explicit "away" override in the Member's settings (§3.5), not a new mechanism.
5. A re-scope/re-delegation happens after a prior delegation failed mid-flight →
   `open_delegated_issue_count` must be recomputed before re-delegating, not reused stale.
   *Unhandled risk:* double-counting capacity, over-committing the agent.

**Platform readiness:**

| Step | Capability | Gap? | Notes |
|------|-----------|------|-------|
| Count check (open delegated Issues vs. `agent_slot_limit`) | Cadenza (reads C3 Linear for the open-Issue count) | small, **right-sized at the architect checkpoint** (was scoped as a full Calendar-based hour engine; MVP only needs a concurrency count — see §1.4) | the full `CapacityPlan` hour engine (Q2a) is retained in the domain model for v2 multi-developer scheduling, not required to ship this gate |
| Auto-delegate (assign in Linear) | C3 (issue-update mutation) | none — native API | docs-only |
| Propose to Member (manual path) | Cadenza UI | new | |

---

### WF5: PR loop to gated merge

**Journey:** The Coding Agent (or a Member, for a manually-assigned Issue) opens a branch/PR
following the Playbook's `branch_naming_pattern` → the native Linear↔GitHub integration (C4)
links the PR to the Issue → `PROpened` fires → the Review Gate (`Playbook.review_gate_rule`) is
enforced externally via GitHub branch protection → on merge, GitHub reports it, Linear
auto-transitions the Issue to Done (native C4) → `PRMerged` fires → `Issue.closed_at` is set, the
agent's capacity slot frees, and (v2) the source Commitment is marked fulfilled.

**ROI:** Eliminates manual PR↔Issue bookkeeping (today: manual close, manual cross-reference);
directly instruments K2 (no-rework rate is measured over exactly this loop).

**Key personas:** Member (reviews/approves per the Review Gate); the Coding Agent.

**Boundaries:**
- Starts when: a branch/PR is opened referencing a Delegated Issue
- Ends when: the Issue reaches `tracker_status = Done` (merge) or the PR closes without merging
  (abandoned path, see edge case 2)
- NOT this workflow: the actual code-review content/quality (the human's or CI's job, not
  Cadenza's); re-scoping a failed delegation (loops back to WF4)

**Edge cases:**
1. CI fails or a reviewer requests changes → the Issue correctly stays open; this *is* K2's
   "rework" case, not a WF5 failure — WF5 must simply not act until `PRMerged` actually fires.
   *Unhandled risk:* a mis-ordered or duplicate webhook could fire a premature "merged" signal and
   close the Issue early (see "Carried to Phase 1," §1.4, on webhook idempotency).
2. The PR is closed **without** merging (abandoned, superseded) → the Issue must return to a
   queued state for WF4 re-delegation, not silently stay "in progress" forever. **New event added
   here:** `PRClosedWithoutMerge` → re-queues the Issue. *Unhandled risk (this is a genuine gap the
   original event list missed):* an abandoned PR leaves the Issue in permanent limbo with nobody
   noticing it needs re-delegating.
3. The branch name doesn't match the Playbook's convention → the native Linear↔GitHub
   title/body-keyword linking (C4) still works as a fallback — purely a C4 configuration concern,
   not something Cadenza needs to solve.
4. `review_gate_rule = ci_plus_agent_reviewer` is configured, but no agent-reviewer exists yet (it
   doesn't, in MVP) → the gate can never pass, every PR on that Project deadlocks. **Fixed at the
   domain level, not just the UI (Phase-1 challenger CRITICAL #4):** `Playbook.review_gate_rule`
   now carries a hard invariant — `ci_plus_agent_reviewer` is rejected by the domain layer itself
   unless `Workspace.agent_reviewer_capability_enabled = true` (§1.4), so no path (UI, API, import,
   admin tooling) can ever persist the deadlocking value in MVP, not merely a grayed-out button.
5. Multiple PRs are opened against the same Issue (a retried agent attempt, an old PR left open)
   → `Issue.pr_url` is singular by design: the first `PROpened` sets it; a second PR on the same
   Issue is flagged as a conflict requiring human resolution, never silently overwritten.
   *Unhandled risk:* a stale PR's later merge double-fires `PRMerged` or gets wrongly credited
   for K2.

**Platform readiness:**

| Step | Capability | Gap? | Notes |
|------|-----------|------|-------|
| Branch/PR open, link to Issue | C4 native Linear↔GitHub | none — configuration only | docs-only |
| Review Gate enforcement | GitHub branch protection (external, read via C7) | `human_approval`: none. `ci_plus_agent_reviewer`: **not buildable in MVP** — no agent-reviewer exists, and is domain-blocked until `agent_reviewer_capability_enabled` | docs-only |
| Auto-close Issue on merge | C4 native | none | docs-only |
| Mirror tracker_status/pr_url/closed_at | C3 webhooks | small (webhook handler) | idempotency per "Carried to Phase 1" |

---

### WF6: Client loop (minimal)

**Journey:** Approved `client_question` items accumulate → a Member batches them into an
`OutboundMessage` (`kind = client_questions_batch`), reviews/edits, approves → delivered via
`gmail_draft` (default) or `direct_send` (opt-in) → `OutboundMessageSent` fires, starting the K4
SLA clock → the Client Contact replies by e-mail → a Member reads the reply and **manually** marks
the specific question(s) answered (automatic reply-threading cannot disambiguate which of several
bundled questions a free-text reply addresses — confirmed out of MVP scope, not assumed away).
Separately: `ExtractionRunCompleted` auto-drafts a `meeting_summary` message per meeting through
the same approval gate; a Member can manually trigger a `progress_report` on demand (no scheduled
cadence in MVP).

**ROI:** Cuts client-reporting time from ~20–30 min of manual drafting per meeting to under 5 min
of review-and-send. K4 (questions closed ≤ 48 h) is this workflow's direct metric.

**Key personas:** Member (drafts, reviews, approves, marks answered); Client Contact (receives,
replies).

**Boundaries:**
- Starts when: at least one approved `client_question` exists, OR a Member manually triggers a
  `progress_report`, OR `ExtractionRunCompleted` fires
- Ends when: the `OutboundMessage` reaches a terminal status (`approved_sent`/`rejected`); the
  separate "has it been answered" tail has no fixed end (K4 just measures against it)
- NOT this workflow: extracting the question (WF2); any client login/portal (confirmed NOT USED)

**Edge cases:**
1. The client replies to the wrong thread, or forwards it internally, so no reply ever reaches a
   tracked inbox → stays `unanswered` past 48 h. This is a correct, honest signal, not a bug — but
   the UI must let a Member mark it answered from any out-of-band channel (a call, Slack), since
   "mark answered" is already a manual action regardless of how the answer actually arrived.
2. `direct_send` is enabled but deliverability fails (spam, bounce) → the client never sees it,
   and this is **worse** than the Gmail-draft path (where the Member's own sent mail is
   self-evidently delivered). **Fixed, not deferred:** added `OutboundMessage.delivery_status` to
   §1.4, mirroring C8's send/bounce response.
3. A Member's manual edit during edit-and-approve introduces a claim with no Evidence backing it
   → explicitly acceptable (the human is now accountable for what they typed); the X4 guardrail
   covers LLM-authored content, not human edits, and this is not mistaken for a gap in it.
4. Two meetings on the same day produce two separate `meeting_summary` drafts for the same client
   → no auto-merging across meetings in MVP; a Member can combine them manually before approving.
   Logged as a §3.5 UI consideration, not a new mechanism.
5. A batch's `recipient_contact_ids` includes a `provisional` Client Contact with no e-mail yet →
   blocked by the invariant added to §1.4 (every recipient must have `provisional = false`),
   rejected at creation rather than silently failing to reach a key stakeholder.

**Platform readiness:**

| Step | Capability | Gap? | Notes |
|------|-----------|------|-------|
| Batch client questions | Cadenza | new (small) | |
| Draft meeting summary | C6 LLM | new | |
| Gmail draft creation | C8 (`drafts.create`) | none — native API | docs-only |
| Direct send + delivery status | C8 (`messages.send`) | small–medium — no native send/bounce webhook, needs DSN-watching (architect checkpoint, re-scored) | flagged for Phase 3 grounding |
| Manual answer marking | Cadenza UI | new (small) | |

---

### WF7: Project memory & stale commitments (v2)

> Written at the same rigor as WF1–WF6 because the checklist demands it, deliberately kept
> shorter because it's out of MVP scope (§3 table) and several pieces depend on **Q-NB6**
> (already logged, §10), not invented here.

**Journey:** Every `ItemApproved` (`decision`/`action_item`) creates or links a `Commitment` →
`Commitment.fulfilled` flips `true` on `PRMerged` (action-item path) or `ClientQuestionAnswered` →
on each subsequent Meeting in the Project, extraction cross-references prior unfulfilled
Commitments against new Segments (was this re-raised?) → a Commitment unfulfilled past
`stale_threshold_days` surfaces in a dedicated Stale view before the next client touchpoint.

**ROI:** Target: zero commitments surfaced by the client before the team ("whatever happened to
X?") — a trust-eroding moment today's manual process cannot reliably prevent.

**Boundaries:**
- Starts when: a Decision or Action Item is approved
- Ends when: `fulfilled = true`, or it's surfaced as Stale and a Member explicitly dismisses or
  re-scopes it (an acknowledged end state, never silently ignored)
- NOT this workflow: fulfilling the commitment itself (WF3/WF4/WF5 for action items, WF6 for
  questions) — WF7 only tracks and surfaces, never acts

**Edge cases:**
1. A Decision spawns zero or several Action Items → no single Issue/Question to key fulfillment
   off (this is exactly **Q-NB6**, left open, not resolved here).
2. The same topic is re-discussed across 3+ meetings without ever formally linking as one
   Commitment → looks like 3 separate things instead of 1 recurring stale item; needs a
   semantic cross-meeting matcher — likely Cadenza's single largest net-new capability, to be
   scoped in full only once WF7 is prioritized.
3. A Commitment becomes irrelevant (client changed their mind) but was never formally reversed →
   would wrongly go stale and false-alarm the PM; needs a "superseded by" link or dismiss reason,
   not a bare fulfilled/not-fulfilled binary.

**Platform readiness:** everything here is new Cadenza domain logic (gap score 5, §4 scale) with
an external dependency on semantic-matching quality — not mapped in commit-level detail this
phase, since it's v2.

---

## 3.5 UI Architecture `PM + UX`

> Cadenza is standalone (Q8) — there is no host platform providing CRUD scaffolding to extend, so
> every page below is necessarily custom. That isn't a red flag here the way it would be for an
> app built on a platform with ready-made pages; it's just the honest consequence of the Q8
> decision, stated once instead of repeated in every row.

**MVP persona:** `owner` only (Q5). `developer` (v2 team growth) gets the same screens scoped to
`Member.project_scope` — not designed separately this phase.

### Navigation (owner)

| Sidebar group | Contains | Notes |
|---------------|----------|-------|
| **Approval Queue** (default landing, badge = pending count) | Extracted Items across all Projects, partitioned into Unowned Queue | Primary daily task — WF2 |
| **Needs Your Call** (badge = count) | Issues with `delegation_blocked_reason ≠ none` | WF4's manual-decision path |
| **Meetings** | Calendar view; unassigned meetings surfaced first | WF1 — where the Meeting→Project assignment fix (§3) actually gets used |
| **Client Comms** | Outbound Message drafts, sent, answer status | WF6 |
| **Projects** | List; each opens to Playbook, Client link, capacity, Auto Mode, repo-context toggle | Settings backing WF3/WF4 |
| **Settings** | Integrations (Calendar/Linear/Vexa/Gmail/Cyrus), Workspace policies (consent silence policy, retention, `agent_reviewer_capability_enabled`) | |

### Dashboard Widgets (owner)

| Widget | Data shown | Click-through |
|--------|-----------|---------------|
| Needs Your Attention | Count across Approval Queue + Unowned Queue + Needs-Your-Call Queue | → the relevant queue |
| Unassigned Meetings | Meetings with `assignment_status = unassigned`, time left in the grace window | → assign-to-Project action, inline |
| Agent Activity | Issues currently delegated, PRs awaiting review vs. `daily_review_capacity` | → Linear / Needs Your Call |
| This Week's Lead Time (K1) | Rolling median Meeting→Linear lead time | → a simple trend view |

### Custom Pages

| Page | URL pattern | Role | Purpose | Building block |
|------|------------|------|---------|----------------|
| Approval Queue | `/queue` | owner | Review/approve/edit/reject/merge Extracted Items, Evidence shown inline (never behind a click) | custom |
| Meeting detail | `/meetings/:id` | owner | Transcript viewer with Segments; linked Extracted Items; quality-flag banner | custom |
| Meetings list | `/meetings` | owner | Assign unassigned meetings to a Project; see consent/capture status | custom |
| Needs Your Call | `/delegation` | owner | Resolve blocked Issues: approve-delegate or assign a human | custom |
| Project settings | `/projects/:id` | owner | Playbook, Client, capacity, Auto Mode, `brief_repo_context_enabled`, `coding_agent_provisioned` | custom |
| Client Comms | `/client-comms` | owner | Draft/review/approve/send Outbound Messages; mark questions answered | custom |
| Integrations & Policies | `/settings` | owner | Connect C1–C8 adapters; set Workspace-level policies | custom |

### Widget Injections

N/A — there is no host application's pages to inject into (standalone, Q8).

### Portal Pages

N/A — Portal NOT USED (§2).

### Key User Flows

| Persona | Task | Flow (login → done) | Clicks | Notes |
|---------|------|---------------------|--------|-------|
| owner | Triage a captured meeting | Login (lands on Queue) → open item (Evidence inline) → Approve/Edit/Reject | 2 | Evidence never requires an extra click — WF2 edge case 2's guardrail |
| owner | Resolve a blocked delegation | Login → Needs Your Call → Approve-delegate or Assign-human | 2 | |
| owner | Assign an unassigned meeting | Login → Meetings (or the dashboard widget) → pick Project → confirm | 3 | Directly exercises the WF1 fix (§3) |
| owner | Send a client update | Login → Client Comms → review draft → Approve & Send/Draft | 3 | |

### Empty States

| Page/Widget | Empty state message | Action |
|-------------|---------------------|--------|
| Approval Queue | "No items waiting. Meetings you capture will show up here after extraction." | — |
| Meetings | "Connect your Google Calendar to start capturing meetings." | Connect Calendar |
| Projects | "Create your first Project and attach a Playbook before assigning meetings to it." | Create Project |
| Client Comms | "No questions waiting on a client answer." | — |

#### Checklist
- [x] Every persona has a defined login-to-primary-task flow — `owner` done; `developer` deferred to v2, noted above, not silently assumed identical
- [x] Navigation grouping matches how users think about their work — mirrors the WF1→WF6 order
- [x] Dashboard widgets answer "what to do next" — all four are action-oriented, not raw data
- [x] Empty states are helpful, not blank pages
- [x] Custom pages use the platform's building blocks — N/A (standalone, no platform to misuse); every page correctly flagged `custom`
- [x] Click count from login to primary task ≤ 3 for each persona
- [x] Portal checks — N/A, Portal NOT USED

---

## 4. Workflow Gap Analysis `Architect`

### Gap Scoring — Atomic Commits

| Score | Meaning |
|-------|---------|
| 0 | Platform/native integration does it, zero Cadenza commits |
| 1 | 1 commit: thin wrapper or config only |
| 2 | 1–2 commits: small gap |
| 3 | 2–3 commits: medium gap |
| 4 | 3–5 commits: large gap |
| 5 | 5+ commits or external dependency with real uncertainty |

### Per-Workflow Gap Matrix

#### WF1: Capture a meeting with consent — Total: 13 atomic commits (was 16 — net −3 after the consent mechanism was grounded and redesigned while writing the Meeting Capture & Consent feature spec, on top of the Phase 4 checkpoint's +2 for the retention sweep)

| Step | Capability | Gap | Scope | Commits | Notes |
|------|-----------|-----|-------|---------|-------|
| Calendar event detected | C2 Google Calendar API | small | app | 2 | webhook/poll handler + event→Meeting mapping; docs-only |
| Meeting → Project assignment | none (new) | medium | app | 3 | list + assign action + grace-window logic (§3 fix) |
| Bot joins with a self-identifying name + Member reminder | C1 Vexa `bot_name` config (rung 2) + Cadenza reminder UI (rung 5, new) | small | app + external | 1 | **re-scored 4 → 1 (the former "Bot joins, announces consent" [2] + "Per-participant consent capture" [2] rows), grounded while writing the feature spec:** a direct check of Vexa's open-core API docs found no chat-send (explicitly "not implemented"), no working TTS (`speak` returns 404 in open-core), and no participant/chat event stream for Google Meet — there is nothing to wrap at rung 3 as originally hoped. The announcement becomes the **Member's own verbal disclosure**, which Cadenza only needs to remind them to do; consent/refusal detection is manual (see the cascade row below), not automated. No longer `docs-only` — grounded to an actual API reference, not just a vendor claim |
| Recording + diarized transcript | C1 Vexa | small | automation | 2 | webhook handler + Segment mapping; docs-only |
| Discard-on-manual-objection cascade | none (new) | small | app | 2 | straightforward delete cascade, now explicitly triggered by the Member's own "discard this meeting" action (no automated detection exists to trigger it otherwise) — same cost as originally scoped for the cascade alone |
| Manual upload fallback | new, text-only | small | app | 1 | **re-scored 4 → 1, fixing a stale row never synced after architect checkpoint #1** — checkpoint #1 already decided (and §3's WF1 platform-readiness row already said) that MVP accepts a **text** transcript upload, not raw audio, so no ASR/diarization service is needed; this row still showed the pre-checkpoint "4 + external ASR" estimate. **Grounded while writing the feature spec:** a live check of Vexa's public API docs confirms Vexa is a live-join-only service with no file-upload transcription endpoint — independently confirming the text-only design was the right call, not just an estimate |
| Scheduled retention/deletion sweep (US-1.5, added at the Phase 4 challenger gate) | none (new) | small | app | 2 | time-based trigger for the **same** cascade logic as the manual-discard path — a daily job finds Transcripts past `retention_days_transcripts` and reuses the existing deletion path; this was already a fully-specified "documented exception" invariant in §1.4 since Phase 0, just never costed |

#### WF2: Meeting → approved items — Total: 18 atomic commits (was 16 — +2 for Auto Mode, US-2.5, added at the Phase 4 challenger gate)

| Step | Capability | Gap | Scope | Commits | Notes |
|------|-----------|-----|-------|---------|-------|
| Trigger extraction on capture | none (new) | small | app | 2 | pure orchestration |
| LLM extraction call | C6 LLM adapter | large | app + external | 4 | prompt engineering + structured-output parsing + Evidence linking — core IP |
| Speaker resolution | none (new) | medium | app | 3 | SpeakerMapping + Provisional Contact creation |
| Approval Queue UI | none (new) | large | app | 4 | multi-entity, multiple actions, Unowned-Queue partition, quality-flag banner |
| New-item notification | none (new) | small | app | 1 | in-app only for MVP; channel TBD |
| Evaluate/apply Auto Mode (US-2.5, added at the Phase 4 challenger gate) | none (new) | small | app | 2 | Project-level toggle (already named in §3.5) + the `approval_mode = auto` legality check (already a §1.4 invariant: only `kind = action_item` **and** `is_client_facing = false`) — WF2's own journey text and edge case 4 already assumed this existed since Phase 1, it was just never costed as its own line |
| Extraction-failure handling (US-2.4, added at the Phase 2 challenger gate) | none (new) | small | app | 2 | distinct `failed` state banner on the Meeting record (never looks like a zero-item completed run) + manual-retry action |

#### WF3: Approved Action Item → Ready, agent-ready Issue — Total: 9 atomic commits (was 10 — re-scored at architect checkpoint #1)

| Step | Capability | Gap | Scope | Commits | Notes |
|------|-----------|-----|-------|---------|-------|
| Draft Issue Brief | C6 LLM + Playbook | large | app + external | 4 | prompt + template rendering + file-hint integration |
| Evaluate DoR | none (new) | small | app | 2 | rule evaluation over the Playbook checklist |
| Create Issue in Linear | C3 (issue-create) | none–small | app + external | 1 | thin wrapper over a native mutation |
| Repo file hints | read-only GitHub API | small | app + external | 2 | **re-scored 3 → 2 at the architect checkpoint:** use GitHub's native code-search API directly rather than a bespoke ranking heuristic — Cyrus explores the repo itself regardless (WF3 edge case 3 already treats a missing hint as a graceful degrade, never a blocker); opt-in (Q13) stays, only the implementation shrinks |

#### WF4: Capacity-aware scheduling & auto-delegation — Total: 6 atomic commits (was 9 — re-scored at architect checkpoint #1)

| Step | Capability | Gap | Scope | Commits | Notes |
|------|-----------|-----|-------|---------|-------|
| Count check (open delegated Issues vs. `agent_slot_limit`) | none (new) | small | app | 2 | **Re-scored from 5 → 2 at the architect checkpoint:** the MVP gate is a concurrency count, not calendar/hour math — see §1.4's MVP-vs-v2 `CapacityPlan` note. The full hour-based engine (Q2a) stays in the domain model for v2 multi-developer scheduling, not costed into MVP |
| Auto-delegate in Linear | C3 (issue-update) | none | app + external | 1 | thin wrapper over a native mutation |
| Needs-Your-Call UI | none (new) | medium | app | 3 | |

#### WF5: PR loop to gated merge — Total: 3 atomic commits (was 4 — the Review Gate guard re-homed to Project Playbook Setup's own `Playbook.review_gate_rule` invariant while writing this feature's own spec, since that's the entity the field actually lives on; not re-built here, just relied upon)

| Step | Capability | Gap | Scope | Commits | Notes |
|------|-----------|-----|-------|---------|-------|
| Branch/PR open, link to Issue | C4 native Linear↔GitHub | **none** | automation | 0 | pure configuration, zero Cadenza code |
| Review Gate guard (`agent_reviewer_capability_enabled` invariant) | **built in Project Playbook Setup, not here** | — | — | 0 (moved) | the domain-level deadlock guard lives on `Playbook`, owned by a sibling spec — this workflow only relies on it holding, same as it relies on GitHub branch protection externally |
| Auto-close Issue on merge | C4 native | none | automation | 0 | |
| Mirror tracker_status/pr_url/closed_at, forward-only PR state machine, `PRClosedWithoutMerge`/`IssueAbandoned`, non-delivery reconciliation | C3 webhooks | medium | app | 3 | **redesigned while writing this feature's own spec:** the original "timestamp last-write-wins" idempotency approach asserted an unconfirmed Linear payload field; replaced with a per-PR forward-only state machine needing no cross-system timestamp. Also added a reconciliation sweep for total webhook non-delivery, a failure mode the original edge-case list never covered |

> **WF5 is the cheapest MVP workflow by a wide margin** — exactly what's expected when a workflow
> is mostly native integration (C4) rather than new domain logic. A healthy sign the capability
> catalog, not invented code, is doing the work here.

#### WF6: Client loop (minimal) — Total: 13 atomic commits (was 10 — +3 for US-6.4/Progress Report at the Phase 2 challenger gate, which §4 had never scored despite `progress_report` existing in the domain model since Phase 0)

| Step | Capability | Gap | Scope | Commits | Notes |
|------|-----------|-----|-------|---------|-------|
| Batch client questions | none (new) | small | app | 2 | |
| Draft meeting summary | C6 LLM | small–medium | app + external | 2 | reuses WF2's LLM plumbing, new prompt/template |
| Gmail draft creation | C8 (`drafts.create`) | none–small | app + external | 1 | thin wrapper |
| Direct send + delivery status | C8 (`messages.send`) | small–medium | app + external | 3 | **re-scored 2 → 3 at the architect checkpoint (underscored, not overscored):** Gmail has no native push webhook for send/bounce status — bounce detection typically means watching the mailbox for an incoming Delivery Status Notification and correlating it back to the sent message, fiddlier than "a webhook"; flagged for Phase 3 grounding alongside the other `docs-only` rows |
| Manual answer marking UI | none (new) | small | app | 2 | |
| Generate Progress Report (US-6.4) | C6 LLM (reuses WF2 plumbing) | small–medium | app + external | 3 | **added at the Phase 2 challenger gate:** aggregation query over recently-completed Issues + answered Questions for a Project, template/compose, and the manual-trigger UI — this `OutboundMessage` kind existed in the domain model since Phase 0 but had no owning story or gap-matrix row until this gate |

#### WF7: Project memory & stale commitments — v2, not scored

Deferred per §3 — blocked on **Q-NB6** before a meaningful commit estimate is possible; the
semantic cross-meeting matcher (edge case 2) alone is likely a 5+ external-dependency effort.

### Gap Summary

> **Re-scored after architect checkpoint #1** (full findings in
> `.ai/specs/app-spec-notes/architect-checkpoint1.md`): WF1 (18→14) and WF4 (9→6) were
> overengineered relative to MVP's actual needs; WF3's file-hints step (3→2) likewise; WF6's
> direct-send step was underscored (2→3). **Business priority also changed:** WF4 moves from P0
> to P1 — its own workaround ("a human manually assigns every Issue") is fully viable and its cost
> no longer justifies equal urgency with the true MVP spine (WF1→WF2→WF3→WF5, the capture-
> extract-issue-merge chain nothing else can substitute for).

| Workflow | Business Priority | Atomic Commits (raw) | Workaround? | Commits (effective) | Blocks ROI? |
|----------|------------------|----------------------|-------------|---------------------|-------------|
| WF1 | P0 | 13 | none practical — manual note-taking defeats the entire premise | 13 | yes |
| WF2 | P0 | 18 | a human writes the summary/issues manually (today's status quo) | 18 | yes |
| WF3 | P0 | 9 | a human hand-writes the Issue Brief (today's status quo) | 9 | yes |
| WF4 | **P1** (was P0 — checkpoint) | 6 | a human manually assigns every Issue (fully viable, not just possible) | 6 | partially — K2 degrades, system still functions; can ship as a fast-follow, not a gate |
| WF5 | P0 | 4 | none needed — mostly native integration already | 4 | no (cheap, but still required to close the loop) |
| WF6 | P1 | 13 | a human manually drafts/sends client e-mail (today's status quo) | 13 | yes, for K4/K3 — core delivery value survives without it |
| WF7 | P2 (v2) | not scored | n/a | n/a | n/a — deferred |

**MVP total: ≈ 63 atomic commits across WF1–WF6** (down from 64 pre-checkpoint-1, then +5 at the
Phase 2 challenger gate for two gaps the Phase 1 gap matrix never scored [US-2.4 extraction-failure
handling, +2; US-6.4 Progress Report, +3], then +4 at the **Phase 4** challenger gate for two more
pre-existing-but-uncosted non-negotiables [US-1.5 the GDPR scheduled retention sweep, +2; US-2.5
Auto Mode evaluation, +2], then **−3 at the Phase 5 feature-spec gate** when direct research
against Vexa's actual API docs (not a vendor claim) confirmed its consent/announcement capability
assumed in WF1 doesn't exist — redesigned around a cheaper Member-mediated mechanism instead of a
bot wrapper that was never buildable as scoped. The true MVP spine is WF1→WF2→WF3→WF5 (44 commits,
P0, the capture→extract→issue→merge chain with no substitute); WF4 (6) and WF6 (13) are real but
can trail as fast-follows without blocking the
spine's own K1 story. The single largest remaining line items are WF2's LLM extraction + Approval
Queue UI (4 + 4) and WF1's extraction-adjacent steps — the genuine engineering core of Cadenza,
not platform wrapping.

#### Checklist
- [x] Every workflow step scored in atomic commits
- [x] Architect checkpoint: workflow-to-platform mapping verified — done, re-mapped above; full findings in `.ai/specs/app-spec-notes/architect-checkpoint1.md`

---

## 4.5 Module Architecture `Architect`

> Cadenza is standalone (Q8) — there is no shared platform and no sibling apps to share modules
> with in the usual sense. The reusability mechanism here is **the adapter boundary itself**:
> every external building block in §0 sits behind a named adapter so a self-hoster can swap Vexa
> for Attendee, Linear for Jira, or Cyrus for Linear Agent without touching Cadenza's own domain
> logic. That boundary is documented below as App modules, not Shared modules.

### Platform capabilities used

| Capability | Usage | Adapter | Notes |
|-----------|-------|---------|-------|
| C1 Vexa | as-is, behind an adapter, for join/record/transcribe only | `MeetingBotAdapter` | consent/announcement is **not** a Vexa capability used here — grounded while writing the Meeting Capture & Consent feature spec (no chat-send/TTS/participant-event capability in Vexa's open-core docs); the Member's own verbal disclosure plus a manual Cadenza-side "discard" action replace what was originally scoped as a bot wrapper |
| C2 Google Calendar | as-is | `CalendarAdapter` | |
| C3 Linear | as-is (API/webhooks), extended via mirrored Issue state | `TrackerAdapter` | |
| C4 Linear↔GitHub native linking | as-is, configuration only | none — zero Cadenza code (§4, WF5) | |
| C5 Cyrus | as-is, behind an adapter | `CodingAgentAdapter` | delegation = Linear assignment, no deeper integration needed |
| C6 LLM (Anthropic/OpenAI/local) | as-is, behind an adapter | `LlmAdapter` | used by WF2 (extraction) and WF3/WF6 (drafting) |
| C7 GitHub (read-only, branch protection) | as-is | via C4 + direct read-only API | Review Gate enforcement is external, not Cadenza's |
| C8 Gmail | as-is, behind an adapter | `EmailAdapter` | `drafts.create` and `messages.send`; bounce handling re-scored at the checkpoint |

### Shared modules

N/A — no other app or platform to share with (Cadenza is standalone). The adapters above are the
project's own internal reusability boundary; see App modules below.

### App modules

| Module | Responsibility | Entities owned | Notes |
|--------|---------------|-----------------|-------|
| Meeting Capture | WF1 — calendar intake, assignment, bot lifecycle, consent, manual text-upload fallback | `Meeting`, `RecordingConsent`, `Transcript`, `Segment` | behind `MeetingBotAdapter` + `CalendarAdapter` |
| Extraction & Approval | WF2 — LLM extraction, Speaker Mapping, the Approval Queue, Unowned Queue | `ExtractionRun`, `ExtractedItem` (+ kind extensions), `SpeakerMapping` | behind `LlmAdapter`; the core differentiator named in the TL;DR |
| Issue Brief Generation | WF3 — Playbook-templated briefs, DoR evaluation, Issue creation | `Playbook`, `IssueBrief`, `Issue` (mirror) | behind `LlmAdapter` + `TrackerAdapter` |
| Scheduler | WF4 — MVP concurrency gate (right-sized at the checkpoint); v2 home for the full hour-based `CapacityPlan` | `Issue.delegation_blocked_reason`, `CapacityPlan` | deliberately thin for MVP — see §1.4's MVP-vs-v2 note |
| PR/Review Mirror | WF5 — webhook-driven Issue-state mirroring, idempotency, the Review Gate domain guard | `Issue` (pr_url/closed_at/tracker_status) | mostly configuration (C4); the one genuinely new piece is webhook idempotency |
| Client Comms | WF6 — batching, drafting, send/draft delivery, manual answer-marking | `OutboundMessage` | behind `EmailAdapter` |
| Project Memory (v2) | WF7 — Commitment tracking, staleness, cross-meeting matching | `Commitment` | not built this phase; blocked on Q-NB6 |

#### Checklist
- [x] Every platform capability listed with explicit usage type and extension points (adapters)
- [x] Every listed capability traces to a workflow — no template defaults
- [x] Shared modules — correctly N/A for a standalone app, reasoned explicitly rather than left blank
- [x] App module count justified — one module per workflow family, following the same WF boundaries already validated by two challenger gates
- [x] No reusable pattern hidden inside an app module — the six adapters are exactly the reusable surface, already named

---

## 5. User Stories `PM`

> Every story: persona + action + measurable outcome, happy path, alternate paths, failure paths.
> All MVP stories are the `owner` persona (internal, single-user per Q5) unless stated otherwise.
> Meeting participants and Client Contacts are external with **no Cadenza account** (§2) — they
> act only through the bot's announcement interface or by e-mail reply, never by logging in.

### WF1: Capture a meeting with consent

**US-1.1** As the owner, I connect my Google Calendar so that Cadenza can see my meetings and
offer them for capture.
Success: OAuth connection succeeds; upcoming meetings with a Meet link appear in the Meetings
list within 1 minute; identity checkpoint — `owner`, internal.
**Happy path:** connect flow completes, meetings list populates.
**Alternate paths:** owner disconnects and reconnects — re-sync is idempotent, no duplicate
`Meeting` rows for a `calendar_event_id` already seen.
**Failure paths:** OAuth is denied, or the token later expires — Settings shows a "reconnect"
state, nothing crashes, and Meetings already captured stay intact (no silent data loss).

**US-1.2** As the owner, I assign an upcoming meeting to a Project so that the bot knows to join
it at the right time.
Success: `assignment_status` becomes `assigned`; `bot_status` reaches `scheduled` before
`scheduled_start`; identity checkpoint — `owner`, internal.
**Happy path:** pick a Project with a configured Playbook from the list, save; the meeting shows
an "assigned" badge.
**Alternate paths:** mark it `ignored` instead — excluded from capture, no further nagging, no
grace-window timeout ever fires for it.
**Failure paths:** the owner tries to assign to a Project with no Playbook — blocked with "attach
a Playbook first," not a silent no-op (ties to WF3 edge case 1). The owner never assigns it in
time — the grace window (`meeting_unassigned_grace_minutes`) closes, the meeting is auto-marked
`not_captured` / `unassigned_at_start`, and it stays visible in the Meetings list with that status
— not quietly dropped.

**US-1.3** As the owner, I'm reminded to announce recording myself and can discard the meeting on
the spot if someone objects, so that consent is actually respected even though the bot has no
announcement or refusal-detection capability of its own.
Success: the bot joins with a self-identifying display name as a passive visual notice; Cadenza
shows the owner a reminder to verbally disclose recording; a "discard this meeting" action is
always one click away for the whole meeting's duration; identity checkpoint — `owner` (internal)
performs the disclosure and the discard action; meeting participants remain external with no
Cadenza identity and no direct interface to the bot at all — **redesigned at this same gate
(originally scoped the opposite way, with the participant acting through the bot's own
interface): grounded while writing the Meeting Capture & Consent feature spec, Vexa's open-core
docs document no chat-send, no working TTS, and no participant-event stream to build a
participant-facing interface on.**
**Happy path:** the owner discloses recording verbally at the meeting's start (prompted by
Cadenza's reminder); nobody objects; silence is treated as consent per the confirmed
`implied_consent` policy (Q15); the meeting captures normally.
**Alternate paths:** a participant joins mid-meeting — the owner is expected to repeat the
disclosure for latecomers themselves (Cadenza cannot automate this either); nothing in Cadenza
tracks whether the owner actually did, since there is no channel to verify it against.
**Failure paths:** a participant objects, at any point — the owner clicks "discard this meeting"
→ `MeetingDiscarded` fires, no audio or transcript persists. *Residual risk, stated, not solved:*
if the owner doesn't notice or act on a verbal objection in real time, Cadenza has no independent
way to catch it — this is now an operational reliance on the owner, a direct and explicit
consequence of Vexa exposing no automated consent channel, not a gap this feature can close with
more code.

**US-1.4** As the owner, I upload a text transcript for a meeting the bot couldn't capture so that
I don't lose the meeting's content.
Success: `Transcript.status` reaches `ready` from the uploaded file; items are extractable exactly
as from an automated capture; identity checkpoint — `owner`, internal.
**Happy path:** upload a plain text file — parsed into `Segment`s with no speaker label, flowing
into WF2 like any other Transcript (unresolved speakers land in the Unowned Queue, by design).
**Alternate paths:** upload a speaker-tagged file (`Name: text` lines) — `Segment.speaker_label`
is set per line, resolved through Speaker Mapping exactly like automated capture. If the Meeting
being uploaded to isn't yet `assigned` to a Project, the upload flow itself prompts for Project
assignment as part of the same action — it never creates an orphaned Transcript with no Project
(this is also stated in the cross-story matrix below, since it touches US-1.2).
**Failure paths:** a malformed or empty file is rejected with a clear error; the Meeting stays
`not_captured` and no partial `Transcript` is created.

**US-1.5** As the owner, meeting recordings and transcripts past the Workspace's retention
window are automatically and permanently deleted so Cadenza never holds data longer than GDPR
allows, without me having to remember to do it.
Success: a scheduled sweep finds every `Transcript` past `retention_days_transcripts` and runs
the same Evidence-cascade deletion as an explicit refusal (`TranscriptRetentionExpired`, §1.4);
identity checkpoint — `owner` configures the retention window once in Workspace settings, the
sweep itself runs with no human in the loop (**added at the Phase 4 challenger gate** — this was
a fully-specified domain invariant since Phase 0 but had no owning story until this gate caught
that the scheduled sweep itself was never costed).
**Happy path:** the sweep runs daily, hard-deletes Transcripts/Segments past the threshold, and
writes the same kind of audit log entry as `MeetingDiscarded` — traceable even though no content
survives it.
**Alternate paths:** a Segment a surviving `ExtractedItem` still cites gets deleted anyway — this
is the **documented, sanctioned exception** to the Evidence invariant (§1.4): GDPR deletion wins
over domain-model purity, and it is the only case where Evidence is allowed to go stale.
**Failure paths:** the sweep job itself fails or is interrupted partway through a batch — it must
be idempotent/resumable (re-running it never double-processes an already-deleted Transcript, and
never leaves a Transcript half-deleted with some but not all of its Segments gone).

### WF2: Meeting → approved items

**US-2.1** As the owner, I review an extracted Action Item with its source quote so that I can
trust it before it becomes a task.
Success: the Evidence snippet is visible inline, never behind a click-through; approve / edit /
reject are all one action away; identity checkpoint — `owner`, internal.
**Happy path:** approve as-is — `status = approved`, `approval_mode = manual`, hands off to WF3.
**Alternate paths:** edit the summary before approving — `status = edited_approved`;
`llm_original_summary_text` (added here, §1.4) preserves the model's original wording for audit
even after the edit.
**Failure paths:** reject — `status = rejected`; the item leaves the active queue but stays
visible under a "rejected" filter (useful for tuning the prompt/Playbook later), never silently
deleted.

**US-2.2** As the owner, I resolve an Unowned Queue item by assigning its owner or confirming a
Provisional Contact so that it can proceed to approval.
Success: `owner_resolution_status` (Action Items) or the speaker's resolution (any kind) flips to
resolved; the item then follows the normal approve/reject path; identity checkpoint — `owner`,
internal.
**Happy path:** pick an existing Member from a dropdown.
**Alternate paths:** the speaker was never seen before — a Provisional Contact stub already exists
(created automatically, §1.4); the owner confirms it with a real name/e-mail or merges it into an
existing Client Contact.
**Failure paths:** the owner tries to approve an item while it's still unresolved — blocked by the
existing Unowned Queue invariant, with an inline message explaining why, not a silent rejection.

**US-2.3** As the owner, I merge a duplicate extracted item into another so the tracker doesn't
get cluttered.
Success: `merged_into_item_id` is set, the item disappears from the active queue but stays visible
in an audit trail; identity checkpoint — `owner`, internal.
**Happy path:** at review time (the merge choice is one of the four original verdicts — approve /
edit-and-approve / reject / merge — so it only ever happens from `pending_approval`, never after
an item is already `approved`; confirmed no race condition exists here, see cross-story matrix),
pick "merge into" and select the target item from the same meeting.
**Alternate paths:** none — intentionally narrow.
**Failure paths:** the owner tries to merge into an item from a different meeting — rejected by
the same-extraction-run invariant (fixed at the Phase-1 challenger gate), with a clear message
that cross-meeting merging isn't supported in MVP.

**US-2.4** As the owner, I'm notified when extraction fails on a captured meeting so a technical
failure never looks like an uneventful meeting.
Success: `ExtractionRun.status = failed` after the automatic retry (WF2 edge case 1) is visibly
distinct in the Meeting record from a `completed` run that legitimately produced zero items; the
owner gets a notification either way; identity checkpoint — `owner`, internal.
**Happy path:** n/a (this story exists for the failure path — **added at the Phase 2 challenger
gate, CRITICAL #2:** WF2's own edge-case list already named this risk ["a captured meeting
silently produces zero items... nobody notices anything is missing"] but no story owned fixing
it before this gate).
**Alternate paths:** the owner triggers a manual retry on the failed run from the Meeting page —
on success, a fresh `ExtractionRun` starts normally and items land in the Approval Queue as usual.
**Failure paths:** the manual retry also fails — the Meeting stays visibly `failed`, retriable
again, never silently reverting to looking like a normal completed-with-zero-items meeting.

**US-2.5** As the owner, I enable Auto Mode on a Project so purely internal, non-client-facing
Action Items skip the manual approval step.
Success: `approval_mode` flips to `auto` only for items where `kind = action_item` **and**
`is_client_facing = false` (the existing §1.4 legality invariant) on an Auto-Mode Project;
identity checkpoint — `owner`, internal (**added at the Phase 4 challenger gate** — WF2's own
journey text and edge case 4 already assumed Auto Mode existed since Phase 1, and §3.5 already
named its UI toggle, but no story or gap-matrix line ever costed building it).
**Happy path:** the owner toggles Auto Mode on for a Project; the next matching Action Item is
auto-approved and proceeds straight to WF3, still fully visible in the Approval Queue's history
(approved, not hidden) for audit.
**Alternate paths:** the owner disables Auto Mode mid-stream — only future items are affected;
anything already auto-approved stays approved, nothing is retroactively un-approved.
**Failure paths:** an item that's unowned, client-facing, or low-confidence is never auto-approved
regardless of the Project's Auto Mode setting — the existing invariant (and the Unowned-Queue/
client-facing blocks from US-2.2/WF2 edge case 4) take precedence; no `OutboundMessage` is ever
auto-approved under any circumstance (X4), a boundary Auto Mode never touches.

### WF3: Approved Action Item → Ready, agent-ready Issue

**US-3.1** As the owner, I review an auto-drafted Issue Brief that already passes Definition of
Ready so that I don't have to write it myself.
Success: the Issue appears in Linear with context, acceptance criteria, test plan, and branch name
filled in, `dor_status = ready`; identity checkpoint — `owner`, internal.
**Happy path:** the brief passes DoR on the LLM's first draft — the owner just glances and moves
on, the 2-minute review target from WF3's ROI.
**Alternate paths:** `brief_repo_context_enabled = true` — file hints are populated too, sourced
from GitHub's native code-search API (right-sized at the architect checkpoint), not a bespoke
ranking heuristic.
**Failure paths:** DoR fails (e.g. the LLM couldn't infer acceptance criteria) — the owner
completes it manually in the Cadenza UI and re-submits; only then does Issue creation proceed.

**US-3.2** As the owner, I'm notified when an Issue Brief can't sync to Linear so that I know an
Issue isn't just quietly missing.
Success: `tracker_sync_status` visibly flips to `failed` with a manual-retry action, distinct from
a normal `ready` state; identity checkpoint — `owner`, internal.
**Happy path:** n/a (this story exists for the failure path).
**Alternate paths:** retry succeeds on the owner's manual trigger — `tracker_sync_status` clears,
`IssueReady` fires (per the corrected trigger, §1.4), handing off to WF4.
**Failure paths:** retries keep failing — the brief stays visibly `failed`, not silently stuck
looking like any other ready brief (WF3 edge case 5).

### WF4: Capacity-aware scheduling & auto-delegation

**US-4.1** As the owner, an internal Ready Issue is automatically delegated to my coding agent so
that I don't have to assign it myself.
Success: the assignee becomes the Coding Agent, `IssueDelegated` fires, the Issue shows
"delegated" in Cadenza; identity checkpoint — `owner` configures it, the Coding Agent is not a
Cadenza identity at all (§2), routed purely through Linear's assignee mechanism.
**Happy path:** the agent has a free slot (`open_delegated_issue_count < agent_slot_limit`) — it's
auto-delegated the moment `IssueReady` fires (now correctly gated on a successful Linear sync too,
per the §1.4 fix above).
**Alternate paths:** the Issue is client-facing (`is_client_facing = true` on its source Action
Item) — never auto-delegated regardless of capacity, always lands in Needs Your Call.
**Failure paths:** the agent is at capacity — the Issue shows `delegation_blocked_reason =
over_capacity` in Needs Your Call, re-evaluated automatically when a slot frees (`PRMerged`/
`PRClosedWithoutMerge`) — the owner never has to manually retry it.

**US-4.2** As the owner, I resolve a blocked delegation from the Needs Your Call queue so that no
Ready Issue sits invisible.
Success: every Issue with `delegation_blocked_reason ≠ none` is visible with its specific reason;
the owner can approve-delegate to the agent or assign a human; identity checkpoint — `owner`,
internal.
**Happy path:** a client-facing Issue — the owner reviews it and manually delegates it to the
agent anyway (their call, since the auto-gate only ever blocks *automatic* delegation, never a
manual one).
**Alternate paths:** the Project isn't agent-provisioned yet — the owner assigns the Issue to
themself (a human) instead.
**Failure paths:** the owner tries to delegate to the agent on a non-provisioned Project — blocked
by the `coding_agent_provisioned` invariant, with a clear message, not a silently-stuck Issue.

### WF5: PR loop to gated merge

**US-5.1** As the owner, I review and merge the agent's PR so that the Issue closes itself with no
manual tracker bookkeeping.
Success: on merge, `Issue.tracker_status` flips to Done automatically and `closed_at` is set — no
manual step in Linear; identity checkpoint — `owner` reviews (the Review Gate in MVP is always
`human_approval`, §1.4), the Coding Agent opened the PR, not a Cadenza identity.
**Happy path:** the PR passes review, merges, the Issue auto-closes (native C4).
**Alternate paths:** the PR needs changes — the agent (or the owner) pushes more commits; the
Issue correctly stays open (this *is* K2's rework signal, not a WF5 failure).
**Failure paths:** the PR is closed without merging (abandoned/superseded) —
`PRClosedWithoutMerge` fires and the Issue automatically re-queues for WF4 re-delegation; it never
sits in permanent, unnoticed limbo (the exact gap the Phase-1 challenger gate caught and closed).

### WF6: Client loop (minimal)

**US-6.1** As the owner, I review and send a batch of client questions so the client isn't kept
waiting on me drafting them from scratch.
Success: the batch is created from approved Client Questions, the owner can edit before sending,
approval always gates delivery regardless of channel; identity checkpoint — `owner`, internal;
the Client Contact is external with no account, reached only by e-mail.
**Happy path:** default `gmail_draft` channel — the owner finds the draft in their own Gmail and
sends it personally (self-evidently delivered, per WF6 edge case 2's reasoning).
**Alternate paths:** `direct_send` enabled — Cadenza sends it directly; `delivery_status` tracks
whether it actually landed (bounce detection re-scored at the architect checkpoint — fiddlier than
a simple webhook, flagged for Phase 3 grounding).
**Failure paths:** a recipient is still a Provisional Contact with no real e-mail — creation is
blocked with a clear message to resolve the contact first (US-2.2 is the resolution path — a
direct cross-story dependency, see the matrix below).

**US-6.2** As the owner, I mark a client question answered after reading the client's reply so
that K4 reflects reality.
Success: `answer_status` flips to `answered`, `answered_at` is recorded, and the action is
reversible if the owner marked the wrong item in a batch by mistake; identity checkpoint —
`owner`, internal.
**Happy path:** the client replied by e-mail — the owner marks it from the Client Comms page.
**Alternate paths:** the client answered out-of-band (a call, Slack) — the owner still marks it
answered manually, the same mechanism either way (confirmed by design, WF6 edge case 1).
**Failure paths:** the owner marks the wrong question in a multi-question batch — the same manual
toggle sets it back to `unanswered`; `ClientQuestionReopened` fires, `answered_at` is cleared, and
K4 (computed live off current `answer_status`/`answered_at`, never an append-only count) is
correct again on its next read — **fixed at the Phase 2 challenger gate (CRITICAL #1):** the
original story said "no data loss" but didn't say the side-effecting event's output was actually
reversed, which would have left K4 and the v2 `Commitment.fulfilled` flag silently stale.

**US-6.3** As the owner, I review and send the auto-drafted Meeting Summary so the client gets a
recap without me writing one from scratch.
Success: the `meeting_summary` `OutboundMessage` is pre-filled by `ExtractionRunCompleted`, the
owner can edit before approving, delivery is gated exactly like US-6.1 (same approval/channel
mechanism, different `kind`); identity checkpoint — `owner`, internal.
**Happy path:** one meeting, one summary — approve and send as drafted or lightly edited.
**Alternate paths:** two meetings with the same Client on the same day produce two separate
`meeting_summary` drafts (WF6 edge case 4) — both surface in the Approval Queue distinctly; the
owner manually combines them into one edited message before sending, or sends both. Cadenza never
silently merges them itself (no reliable rule for "these are the same update").
**Failure paths:** the `ExtractionRun` that would have produced this summary fails (see US-2.4) —
no `meeting_summary` draft is ever created for that meeting; the owner falls back to drafting one
manually from the Meeting record, same as any other missing-summary case, never a silent gap with
no UI trace.

**US-6.4** As the owner, I trigger and send a Progress Report for a Project so the client gets a
status update without me compiling one by hand.
Success: a `progress_report` `OutboundMessage` is created on manual trigger (no automatic event —
confirmed in §1.4), drafted from recently completed Issues and answered questions for the Project,
gated through the same approval/channel mechanism as any other Outbound Message; identity
checkpoint — `owner`, internal.
**Happy path:** the owner triggers it from the Project page, reviews, approves, sends.
**Alternate paths:** triggered with nothing new to report since the last one — the draft says so
explicitly rather than fabricating filler content.
**Failure paths:** the owner triggers it twice in quick succession before sending the first — both
drafts coexist in the Approval Queue (no dedup rule exists for `progress_report`, unlike the
`merged_into_existing` path for `ExtractedItem`s); the owner discards the stale one manually,
same mechanism as rejecting any other pending Outbound Message.

### WF7: Project memory & stale commitments (v2)

**US-7.1** (v2 — not in MVP phasing) As the owner, I see a Stale Commitment surfaced before the
client asks about it so that nothing falls through the cracks.
Success: a Commitment past its staleness threshold appears in a dedicated view; identity
checkpoint — `owner`, internal.
**Happy path:** an Issue never progressed — the linked Commitment goes stale and surfaces.
**Alternate paths:** the client re-raises the same topic in a later meeting — cross-referencing it
needs the semantic cross-meeting matcher flagged as WF7's hardest piece (§3).
**Failure paths:** a `Decision` that spawned zero or several Action Items has no single fulfillment
path — **explicitly blocked by Q-NB6**, not invented a resolution for here; this story's success
criteria stays N/A for that case until Q-NB6 is answered.

### Default User Stories

**US-0.1** As someone evaluating Cadenza, I run the documented seed command and get a
pre-configured demo Workspace with the `owner` role so that I can log in and test the whole
pipeline without manual setup.
Success:
- One seeded `owner` user, credentials logged to the console at seed time
- Login shows only the UI §3.5 defines for `owner` — there's only one role to seed in MVP (§2)
- Seeding is idempotent — running it twice creates no duplicates
- Demo user e-mail follows a documented pattern (e.g. `owner@demo.local`)
**Failure paths (added at the Phase 2 challenger gate, WARNING #9):** the seed run is interrupted
partway (e.g. the Workspace row commits but Member creation fails) — re-running it from scratch
must not leave two partial Workspaces; the seed script is wrapped in a single transaction, not a
sequence of independent writes. Run against a non-empty database — refuses with a clear error
("already seeded" / "target database not empty") rather than creating a second demo Workspace
silently alongside real data.

**US-0.2** As someone evaluating Cadenza, I start it after seeding and see realistic demo data so
that I can understand the domain without reading source code.
Success:
- 2–3 demo Meetings across lifecycle states (captured-and-triaged, awaiting assignment,
  `not_captured` with a reason) — so the Meetings list isn't empty or trivially uniform
- Demo Extracted Items across statuses (`pending_approval`, `approved`, `rejected`,
  `merged_into_existing`), including at least one in the Unowned Queue and one tagged
  `low_confidence`
- Demo Issues across `delegation_blocked_reason` states, including one actually delegated and one
  with a merged PR (closed)
- A demo `OutboundMessage` in each channel (`gmail_draft`, `direct_send`) and one answered
  `ClientQuestion`
- All demo entity names contain a "Demo" marker
**Failure paths (added at the Phase 2 challenger gate, WARNING #9):** the seed script is re-run
after the owner has already created real data in the demo Workspace — it must detect
non-seed-marked rows and refuse rather than deleting or overwriting real content it doesn't own.

#### Checklist (domain stories)
- [x] Every story has persona + action + measurable outcome + success criteria
- [x] Every story has alternate and failure paths — no happy-path-only stories
- [x] Every story traces to a workflow step — no orphan stories
- [x] Identity checkpoint per story — stated inline per story
- [x] No weak stories — every action is a specific, testable verb, not "manage"/"track"/"handle"

#### Checklist (default stories)
- [x] US-0.1: demo user seeded for the one MVP role, idempotent, known password
- [x] US-0.2: demo data covers every major domain concept across lifecycle states

---

## Cross-Story Impact Matrix

| Story | State changed | Stories affected | Impact | Mitigation |
|-------|---------------|-------------------|--------|-----------|
| US-1.2 | `Meeting.assignment_status` | WF1's own bot-join precondition | Without assignment, the bot never joins — this is the intended gate, not a conflict | Already enforced by the invariant added at the Phase-1 challenger gate |
| US-2.2 | `ClientContact.provisional` → `false` (confirming/merging a Provisional Contact) | US-6.1 | A `client_question` whose speaker was a Provisional Contact **cannot** be batched into an `OutboundMessage` until US-2.2 resolves it — the recipient-email invariant (§1.4) blocks it | Stated explicitly here rather than left implicit; the Client Comms UI (§3.5) should surface *why* a question can't be batched yet, pointing back to the unresolved contact |
| US-2.3 | `ExtractedItem.status = merged_into_existing` | WF3 (US-3.1) | **Checked, no conflict:** merging is only ever a review-time verdict on a `pending_approval` item (one of the four original choices), never performed after `approved` — so a merge can never orphan an already-drafted `IssueBrief`. Confirmed explicitly rather than assumed | No mitigation needed — the ordering already prevents the race |
| US-4.1 (auto-delegate) | `Issue.delegated_at`, `assignee_type` | US-4.2 (manual delegate) | **Race condition:** the scheduler could auto-delegate an Issue at the same moment the owner manually delegates it from Needs Your Call | **Mitigation added:** delegation is idempotent on `Issue.delegated_at` — the first write wins, a concurrent second attempt is a no-op with a UI notice ("already delegated"), never a double-assignment |
| US-5.1 (PR merge auto-closes) | `Issue.tracker_status`, `closed_at` | US-4.2 (manually-assigned Issues) | **Checked, no conflict:** WF5's native auto-close (C4) applies to any `assignee_type`, not only agent-delegated Issues — a manually-assigned Issue closes on merge exactly the same way. Confirmed explicitly, not assumed | No mitigation needed |
| US-1.4 (manual upload) | `Transcript`, `Meeting.assignment_status` (if previously unassigned) | US-1.2 | **Dependency, not a conflict:** the upload flow itself prompts for Project assignment when needed, so it can never create an orphaned Transcript with no Project — stated once here instead of risking two inconsistent descriptions of the same rule | The upload UI (§3.5) is the single place this is implemented |
| US-6.2 (mark answered), US-5.1 (merge), US-2.1 (approve) | `ClientQuestionAnswered`, `PRMerged`, `ItemApproved` events | WF7 (US-7.1, v2) | **Forward-compatibility note, not a conflict:** these MVP events already exist and fire correctly; when WF7 ships in v2 it consumes them as-is — no MVP story needs to change to support it later | None needed now — recorded so Phase 4 phasing doesn't assume rework |
| US-3.2 (Linear sync retry) | `IssueBrief.tracker_sync_status`, `Issue.tracker_issue_id` | US-4.1 (auto-delegate) | **Stale precondition, added as its own row at the Phase 2 challenger gate (WARNING #7a):** this interaction was already resolved in prose (the `IssueReady` event is conjoined on successful sync, §1.4) but never recorded as a matrix row in its own right, risking the fix being missed on a future re-read | Already fixed via the `IssueReady` conjoined-condition change — this row exists purely so the matrix is self-sufficient without reading WF4's prose |
| US-2.4 (extraction failure) | `ExtractionRun.status = failed` | US-6.3 (Meeting Summary) | **Dependency, not a conflict, added at the Phase 2 challenger gate:** `ExtractionRunCompleted` never fires on a failed run, so no `meeting_summary` draft is auto-created for that meeting — US-6.3's own failure path already states the manual fallback | No mitigation needed beyond US-6.3's stated fallback — recorded here so the dependency is visible from both sides |
| US-6.2 (mark answered / reopen) | `ClientQuestionAnswered` / `ClientQuestionReopened`, `answer_status`, `answered_at` | K4 (live metric) | **Fixed at the Phase 2 challenger gate (CRITICAL #1):** reopening a wrongly-marked question must clear `answered_at`, or K4 (computed live) would keep counting it as answered-on-time after the correction | `ClientQuestionReopened` event added (§1.4); K4 defined as a live query over current field state, never an append-only counter |
| US-1.5 (retention sweep) | hard-deletes `Transcript`/`Segment` rows | US-1.4 (manual upload), any `ExtractedItem` still citing a deleted Segment | **Checked, no new conflict — added at the Phase 4 challenger gate:** this is exactly the "documented, sanctioned exception" to the Evidence invariant that §1.4 specified since Phase 0 (GDPR deletion wins over domain-model purity); US-1.4-uploaded Transcripts age out through the identical path as bot-captured ones, no special case needed | No new mitigation — the exception was already written; this row exists so the sweep's interaction with it is visible in the matrix, not only in §1.4's invariant list |
| US-2.5 (Auto Mode) | `ExtractedItem.approval_mode = auto`, `status = approved` (no human action) | US-2.1 (manual approve), US-4.1 (auto-delegate) | **Checked, no conflict — added at the Phase 4 challenger gate:** an auto-approved item hands off to WF3/WF4 through the exact same `ItemApproved`/`IssueReady` events a manually-approved item does; WF4's own `is_client_facing` gate and the Unowned-Queue block are untouched by Auto Mode, since both are enforced *before* approval, not bypassed by it | No mitigation needed — Auto Mode only skips the human click, never the invariants that gate it |

### Conflict patterns checked

- **Race conditions:** found and mitigated (US-4.1 vs. US-4.2, idempotent delegation).
- **Cascade storms:** none found — the event chain (`MeetingCaptured` → `ExtractionRunCompleted` →
  `ItemApproved` → `IssueReady` → `IssueDelegated` → `PRMerged`/`PRClosedWithoutMerge`) is linear
  per Issue, with no story triggering an unbounded reaction chain.
- **Stale preconditions:** the `IssueReady` timing fix (§1.4, found while drafting US-4.1) was
  exactly this pattern — fixed, not deferred.
- **Orphaned references:** US-2.3's merge-at-review-only rule prevents the one orphaning risk
  that existed (merging an already-approved item); US-1.4's assignment-on-upload rule prevents an
  orphaned Project-less Transcript.
- **Timing gaps:** US-6.1's Provisional-Contact block (via US-2.2) is the one real timing
  dependency found — mitigated by surfacing the reason in the UI rather than a silent failure.

#### Checklist
- [x] Every story's state changes checked against every other story's preconditions
- [x] Missing stories, contradictions, and missing domain events fixed now (`llm_original_summary_text`, the `IssueReady` timing fix, `ClientQuestionReopened`) — not deferred as open questions
- [x] Race conditions identified have a stated mitigation
- [x] Phase 2 challenger gate run (fresh subagent): 3 CRITICAL fixed inline (US-6.2 reversal event,
  US-2.4 extraction-failure story, US-6.0/US-6.4 missing Outbound Message stories); 7 WARNING — 2
  fixed inline (the US-3.2↔US-4.1 matrix row, US-0.1/0.2 failure paths), 5 logged as non-blocking
  Open Questions (Q-NB8–Q-NB12, §10) rather than invented a resolution for. Full findings in
  `.ai/specs/app-spec-notes/challenger-phase2.md`

---

## 6. User Story Gap Analysis `Architect`

> Phase 3: every story is walked through §0's capability ladder — (1) the block already does it,
> zero code; (2) configuration of the block; (3) the block's extension point (webhook, MCP, Agent
> SDK); (4) Cadenza orchestration logic; (5) new Cadenza domain code — stopping at the first
> match. No `platform.repo` is configured for Cadenza (it integrates external SaaS/OSS blocks,
> not a host application framework — Q8), so no mapping here can be grounded by `om-gap-analysis`
> against a validated checkout; every row stays `docs-only` exactly as it already was in §0/§4,
> and the specific claims that decide MVP phasing are consolidated in **Q-NB13** below rather than
> re-stated story by story.

| Story | Rung reached | Capability | Atomic Commits | Notes |
|-------|--------------|-----------|-----------------|-------|
| US-1.1 (Calendar connect) | 4 — Cadenza orchestration over C2's extension point | C2 Google Calendar API | 2 | OAuth + webhook/poll → Meeting mapping; `docs-only` (push vs. poll cadence unconfirmed) |
| US-1.2 (assign Meeting→Project) | 5 — new | none | 3 | no block does project-assignment; list UI + grace-window logic |
| US-1.3 (consent announce/capture + discard) | 2 for `bot_name` config (rung 2, confirmed) + 5 for the discard cascade (new) | C1 Vexa `bot_name` config | 1 (name+reminder) + 2 (discard cascade) | **resolved, re-scored down — grounded, not `docs-only`.** This was flagged as WF1's highest-priority risk when §6 first ran (Phase 3); direct research against Vexa's open-core API docs during the F1 feature spec confirmed no announcement/refusal-detection capability exists at all (no chat-send, no working TTS, no participant-event stream), so there was no rung-3 wrapper to find — the mechanism was redesigned around a Member-mediated disclosure instead, at a lower cost (4→3) than either rung-3 or rung-5 estimate first assumed |
| US-1.4 (manual upload fallback) | 5 — new + external ASR | C1 claim does not cover this path | 4 | **the single highest-risk gap in the whole MVP** — needs a separate diarization service if Vexa is bot-join-only; rung could not even reach 3 without that confirmation |
| US-2.1–2.3 (review/resolve/merge) | 5 — new (Approval Queue UI, Speaker Mapping) | C6 LLM feeds it (rung 3 for extraction itself, below) | 10 (within WF2's 16) | the Approval Queue surface is Cadenza's own differentiator — no block provides a human-review inbox for extracted items |
| — LLM extraction call (underlies US-2.1–2.4) | 3 — C6's own API, not Cadenza's orchestration | C6 LLM adapter | 4 | prompt + structured-output parsing; `n/a` grounding (contract-only capability, not a vendor doc claim) |
| US-2.4 (extraction-failure handling) | 4 — Cadenza orchestration (retry + distinct failed state) | C6 (reacting to its failure) | 2 | added at the Phase 2 challenger gate; the retry call itself is rung 3, the failure-surfacing is rung 4 |
| US-3.1 (Issue Brief + DoR) | 3 for Issue creation, 5 for brief drafting/DoR | C3 (create mutation, rung 1–2: "thin wrapper over a native mutation") + C6 (drafting, rung 3) + DoR eval (new, rung 5) | 1 (create) + 4 (draft) + 2 (DoR) | Issue creation is as cheap as this spec gets short of WF5; the brief/DoR logic is genuine new domain code |
| US-3.1 repo file hints (alternate path) | 3 — re-scored at architect checkpoint #1 | GitHub native code-search API | 2 | moved from a bespoke rung-5 ranking heuristic to GitHub's own extension point — exactly the kind of re-mapping this ladder is meant to force |
| US-3.2 (sync-retry notification) | 4 — orchestration | C3 (reacting to its failure) | 0 incremental | folds into the Create-Issue commit already counted; the `IssueReady` timing fix (§1.4) is a wiring change, not new scope |
| US-4.1 (auto-delegate) | 5 for the count check, 1–2 for the write | none (count) / C3 issue-update mutation (write) | 2 (count) + 1 (write) | the concurrency-count gate (re-scored at checkpoint #1 from an hour-based engine) is the only new logic; the actual delegation write is as thin as WF5's |
| US-4.2 (Needs-Your-Call UI) | 5 — new | none | 3 | no block surfaces a "blocked and why" queue |
| US-5.1 (PR loop to merge) | **1–2 — the cheapest rung in the entire spec** for linking/close; 5 for the one new invariant | C4 native Linear↔GitHub (zero code) + C3 webhooks (rung 3, mirroring) | 0 (link) + 0 (auto-close) + 1 (Review Gate guard, new) + 3 (webhook mirroring, rung 3) | confirms WF5's Phase 1 finding: this workflow is mostly configuration, not code — the healthiest signal in the gap analysis that the catalog, not invented logic, is doing the work |
| US-6.1 (client questions batch + send) | 5 (batch) / 1–2 (Gmail draft) / 3 (direct send) | none (batch) / C8 `drafts.create` (rung 1–2) / C8 `messages.send` (rung 3) | 2 + 1 + 3 | direct-send's bounce handling is the other major `docs-only` risk (Q-NB13) — Gmail has no push webhook for it |
| US-6.2 (mark answered/reopened) | 5 — new | none | 2 | no block tracks "did the client reply" against an internal question record |
| US-6.3 (Meeting Summary) | 3 — reuses C6's extension point | C6 LLM adapter | 2 | same drafting mechanism as US-2.1's extraction, new prompt/template only |
| US-6.4 (Progress Report) | 3 for drafting, 5 for aggregation/trigger | C6 (rung 3) + new aggregation query + trigger UI (rung 5) | 3 | the gap this story itself surfaced at the Phase 2 gate — `progress_report` had no platform mapping until now |
| US-7.1 (v2) | not walked — blocked on Q-NB6 before a rung can even be assigned | — | not scored | the semantic cross-meeting matcher (WF7 edge case 2) is very unlikely to reach above rung 5 even once scoped |
| US-0.1/US-0.2 (seed/demo) | 5 — new | none | 2 | no block seeds Cadenza's own domain data |
| US-1.5 (retention sweep) | 5 — new (orchestration of an existing cascade) | none (the cascade itself is already built for US-1.3's discard path) | 2 | **added retroactively at the Phase 4 challenger gate** — this row didn't exist when Phase 3's ladder walk first ran; included here for completeness rather than left as a Phase-4-only addendum |
| US-2.5 (Auto Mode) | 5 — new (a Project-level toggle + an already-modeled legality check) | none | 2 | **added retroactively at the Phase 4 challenger gate** — same reason as US-1.5 |

**Ladder-walk finding:** every story that reaches rung 1–3 does so through C3/C4/C6/C8's own
native mutations or APIs, exactly as the capability catalog promises — no story was found using
new code where a cheaper rung existed that §4/checkpoint #1 hadn't already caught (WF3's file
hints, WF4's concurrency count). The stories that land on rung 5 (Approval Queue, Speaker Mapping,
Needs-Your-Call, seed data, most of WF6's drafting/batching) are Cadenza's own differentiating
domain logic — no capability in §0 claims to provide a human-review inbox, speaker resolution, or
a capacity-aware delegation queue, so rung 5 is the correct, not the lazy, answer for them.

**Revised MVP total at Phase 3 close: ≈ 64 atomic commits** (62 from the Phase-2-updated §4 + 2
for seed/demo data, US-0.1/0.2) — **unchanged by the ladder walk itself**: Phase 3 re-confirmed
the Phase 1/checkpoint-1 scoring story by story rather than finding a new re-scoring opportunity.
**Superseded at Phase 4** (US-1.5 retention sweep +2, US-2.5 Auto Mode +2 — see §7, both caught by
the Phase 4 challenger gate, not by this ladder walk): total was **≈ 68 atomic commits**.
**Superseded again during the Phase 5 F1 feature spec** (US-1.3 re-scored 4→1 net, −3, after
direct research against Vexa's API docs found no consent/announcement capability to build on —
see §4 WF1, §1.4 `RecordingConsent`): current total is **≈ 65 atomic commits**.

#### Checklist
- [x] Every story mapped to a specific platform capability/mechanism with an atomic-commit estimate, now with an explicit capability-ladder rung (1–5) per the Phase 3 procedure
- [x] Every mapping that decides a phase is `docs-only` and logged — consolidated as **Q-NB13** (§10) rather than repeated per row; no `platform.repo`/tracker descriptor is configured, so none could be grounded against a validated checkout or checked against upstream PRs/issues
- [x] Architect checkpoint #2 (story-to-platform mapping: missed capability? overengineered?) — run below

### Architect checkpoint #2

Dispatched a fresh-context subagent with the App Spec so far and the §0 capability catalog, asked
only: (a) did we miss a platform capability a high-scored gap could use instead, and (b) did we
overengineer anything where configuration or an extension point would suffice.

**Verdict: 3 findings under (a), 2 under (b) — none confirmed, none blocking.** The strongest (a)
finding is that Linear's native Triage inbox might absorb the Action-Item slice of the Approval
Queue UI (the single largest new-code line item in this spec); the strongest (b) finding is that
Cyrus's own Linear-Agent-SDK polling loop might already self-throttle, making WF4's persisted
concurrency count-check partly redundant. Every finding is a vendor-capability claim that needs a
cheap spike, not a domain decision this spec can resolve by more analysis — consolidated as
**Q-NB14** (§10) rather than re-opening §4/§6's scoring now. Full reasoning in
`.ai/specs/app-spec-notes/architect-checkpoint2.md`.

---

## 7. Phasing & Rollout `PM`

> Ordered by business priority × gap score × blocker status (§4 Gap Summary). Each phase ships a
> complete, usable increment with a real workaround for anything deferred — never a half-done
> workflow. WF7 (v2) is excluded from MVP phasing entirely (blocked on Q-NB6, not scored in §4).

### Phase 1: Capture → Approve → Ready Issue → Merge (the spine)

**Goal:** The owner can run a real client/team meeting through Cadenza end to end — captured
with consent, triaged into an evidence-linked queue, turned into an agent-ready Linear Issue, and
closed automatically when the agent's PR merges — with no Cadenza code for scheduling or client
comms yet.

**Why this order:** WF1→WF2→WF3→WF5 is the one chain with **no practical workaround** — it's the
product's entire premise (§4 Gap Summary). WF4 and WF6 both have a fully viable manual
workaround (the owner assigns Issues and writes client e-mails by hand, today's status quo), so
neither one gates this phase.

| Story | What ships | Commits |
|-------|-----------|---------|
| US-1.1–1.4 | Calendar connect, Meeting→Project assignment, bot self-identifying name + Member consent reminder, manual-discard cascade, manual transcript upload fallback | 11 |
| US-1.5 | Scheduled GDPR retention/deletion sweep (added at the Phase 4 challenger gate) | 2 |
| US-2.1–2.4 | Extraction, Approval Queue (approve/edit/reject/merge), Unowned Queue + Provisional Contacts, extraction-failure handling | 16 |
| US-2.5 | Auto Mode — skip manual approval for internal, non-client-facing Action Items (added at the Phase 4 challenger gate) | 2 |
| US-3.1–3.2 | Issue Brief drafting, DoR evaluation, Linear Issue creation, sync-failure retry | 9 |
| US-5.1 | PR↔Issue link (native), Review Gate guard, auto-close on merge, `PRClosedWithoutMerge` re-queue | 4 |
| US-0.1/0.2 | Seed owner user + realistic demo data across all of the above | 2 |

**Total: 46 atomic commits**
**Workaround:** no Cadenza scheduling yet — the owner manually sets the assignee on a Ready
Issue in Linear itself (zero Cadenza code, C3 native); WF4 (Phase 2) removes this one manual step.

**Acceptance criteria:** `DDD writes, PM challenges`

**Domain criteria** `DDD`:
- [x] An `ExtractedItem` with zero `evidence_segment_ids` is never created (X4) — kept, core
  hallucination guardrail
- [x] A `Meeting` with `consent_outcome = refused_discarded` has no `Transcript`, `Segment`, or
  `ExtractionRun` — kept, GDPR-mandated
- [x] `IssueReady` fires only when `dor_status = ready` **and** `tracker_issue_id` is assigned —
  kept, prevents WF4 (and a human) from acting on an Issue that doesn't exist in Linear yet
- [x] Every `PROpened` Issue reaches exactly one terminal WF5 state (`PRMerged` or
  `PRClosedWithoutMerge`) — no Issue is left in permanent limbo — kept, this is the exact gap the
  Phase 1 challenger gate found and closed
- [x] `ExtractionRun.status = failed` is a visibly distinct Meeting state from `completed` with
  zero items — kept, this is what US-2.4 exists to guarantee
- [x] `ExtractedItem.status = merged_into_existing` always shares `extraction_run_id` with its
  merge target — kept (**added at the Phase 4 challenger gate, WARNING #3:** already a §1.4
  invariant protecting US-2.3, which ships in this phase, but previously missing from this list)
- [x] `ClientContact.provisional = false` always has an `email` — kept (**added at the Phase 4
  challenger gate, WARNING #3:** already a §1.4 invariant protecting US-2.2's Provisional-Contact
  confirmation, which also ships in this phase)
- [x] `Transcript`/`Segment` rows past `retention_days_transcripts` are hard-deleted by a
  scheduled sweep, not left to accumulate indefinitely — kept, this is what US-1.5 exists to
  guarantee (**added at the Phase 4 challenger gate, CRITICAL #1**)
- [x] `approval_mode = auto` is only legal when `kind = action_item` **and**
  `is_client_facing = false`; no `OutboundMessage` is ever auto-approved under any circumstance —
  kept, this is what US-2.5 (Auto Mode) must never be allowed to weaken (**added at the Phase 4
  challenger gate, CRITICAL #2**)
- ~~`ExtractedItem.project_id` must always equal its Meeting's current `assignment_status` target,
  enforced as an ongoing cross-aggregate consistency check~~ — **cut by the PM challenge below**

**PM's challenges to the DDD criteria:** Cut the `project_id`-consistency invariant from an
*ongoing* enforced check down to a *creation-time-only* one. MVP doesn't support reassigning an
already-`assigned` Meeting to a different Project (Q-NB9 is still open, default assumption is
"unsupported"), so there is no code path that could ever violate a stricter ongoing check — it
would be invariant-shaped work defending against a mutation that can't happen yet. Keep the
creation-time guarantee (cheap, already implied by how `project_id` is set); build the ongoing
cross-aggregate check only if/when Q-NB9 is answered "reassignment is supported." Every other DDD
criterion stood — all protect either X4's anti-hallucination guarantee, a GDPR obligation, or a
dead-end this spec already paid to find and close; none of those are optional at Phase 1.

**Business criteria** `PM`:
- [x] The owner connects their Google Calendar and sees upcoming meetings offered for capture
- [x] The owner assigns a meeting to a Project with a configured Playbook and the bot joins it
  automatically, announcing consent
- [x] A meeting participant refuses recording and the whole meeting is discarded, never partially
  kept
- [x] The owner reviews an extracted item with its evidence quote and approves/edits/rejects/
  merges it in one action, from the Approval Queue
- [x] The owner sees an agent-ready Linear Issue appear automatically from an approved Action
  Item, with context/acceptance criteria/tests/branch name already filled in
- [x] The Coding Agent (via Linear, manually assigned per Phase 1's workaround) opens a PR, and
  the owner sees the Issue close itself automatically on merge, with no manual tracker step
- [x] The owner uploads a manual transcript when the bot couldn't capture a meeting, and it flows
  into the same Approval Queue as an automated capture (US-1.4) — **added at the Phase 4
  challenger gate, WARNING #5:** the resilience stories shipping in this phase had no business
  criterion verifying them before this gate
- [x] The owner resolves an Unowned Queue item (an unrecognized speaker) by assigning it or
  confirming a Provisional Contact, and it then proceeds to normal approval (US-2.2)
- [x] The owner is notified when extraction fails on a captured meeting, distinctly from a
  meeting that legitimately produced nothing, and can retry it (US-2.4)
- [x] The owner is notified when an Issue Brief can't sync to Linear, with a visible retry action,
  distinct from a normal `ready` brief (US-3.2)

**Value delivered:**
- **Business value:** Replaces the entire today's-status-quo chain (re-watch recording → write
  notes → hand-write a Linear ticket → hope the agent/dev understands it → remember to close it)
  with one approval pass per meeting.
- **ROI metric:** K1 (meeting → Linear lead time) — baseline 24–72 h, target ≤ 1 h — is fully
  achievable and fully measurable at the end of this phase alone, since WF4/WF6 don't gate it.

---

### Phase 2: Capacity-aware auto-delegation

**Goal:** Ready Issues that are internal (not client-facing) and within the agent's concurrency
limit are delegated automatically — the owner stops manually assigning every Issue in Linear.

**Why this order:** P1, not P0 — Phase 1's manual-assignment workaround is fully viable (§4 Gap
Summary), so this phase is a throughput improvement on an already-working spine, not a blocker
for it. **Ordering against Phase 3 is a judgment call, not a derived fact — logged as Q-NB15
(added at the Phase 4 challenger gate, WARNING #6):** WF4 and WF6 are tied at P1 with an equally
viable workaround each; this phase ships first mainly because it's cheaper (6 vs. 13 commits) and
lower-risk (purely internal, no client-facing blast radius if something's off). The counter-case
is real: Cadenza's paying segment (agencies billing clients) arguably gets more direct value from
WF6 closing the client-trust loop (K3/K4) than from this phase's owner-only convenience — if the
requester weighs client-facing value higher than sequencing cost, Phase 2 and Phase 3 should swap.

| Story | What ships | Commits |
|-------|-----------|---------|
| US-4.1 | Auto-delegate within capacity; client-facing Issues always route to Needs Your Call | 2 |
| US-4.2 | Needs-Your-Call queue — resolve any blocked delegation with a reason | 1 + 3 |

**Total: 6 atomic commits**
**Workaround:** none needed going forward — this phase *removes* Phase 1's workaround.

**Acceptance criteria:** `DDD writes, PM challenges`

**Domain criteria** `DDD`:
- [x] `Issue.delegated_at` is set at most once — concurrent auto- and manual-delegation attempts
  on the same Issue never produce a double-assignment (idempotent, first-write-wins) — kept, this
  is a real race the Cross-Story Impact Matrix found and mitigated
- [x] An Issue whose source Action Item has `is_client_facing = true` is never auto-delegated,
  regardless of available capacity — kept, this is the non-negotiable human-in-the-loop boundary
  for client-visible work
- [x] `delegation_blocked_reason` is always populated with a specific reason when it isn't `none`,
  and is automatically re-evaluated on `PRMerged`/`PRClosedWithoutMerge` — kept, otherwise a
  blocked Issue sits invisible until the owner happens to re-check it
- [x] An Issue cannot be delegated to the Coding Agent while its Project has
  `coding_agent_provisioned = false` — kept, prevents delegating into a Project that was never set
  up for it
- ~~A DB-level atomic increment guards the two-different-Issues-near-simultaneously capacity race
  (Q-NB11)~~ — **cut by the PM challenge below**

**PM's challenges to the DDD criteria:** Cut the atomic-increment guard for Q-NB11's
two-different-Issues TOCTOU race. At MVP's actual configuration — `agent_slot_limit` defaulting
to 1, single human + single agent — the window for two *different* Ready Issues to both read a
stale count at the same instant is vanishingly small. "Self-correcting" here means specifically
that the *next* capacity re-check (on the next `IssueReady`, `PRMerged`, or `PRClosedWithoutMerge`
event) stops the count from drifting any further wrong — it does **not** mean an already-made
over-delegation reverses itself; if it ever happens, the owner sees one extra Issue briefly
assigned to the agent beyond its stated limit, not data corruption (**reworded at the Phase 4
challenger gate, WARNING #4**, cross-referencing **Q-NB14**'s separate, still-unconfirmed finding
that Cyrus's own Linear-Agent-SDK polling loop may self-throttle its own parallelism regardless —
if that's confirmed true, this race may not even be reachable in practice). Building a DB-level
atomic guard now is solving a v2-scale concurrency problem at v0 scale; revisit if/when
`agent_slot_limit` ever exceeds 1 or Q-NB14 is answered "no, Cyrus doesn't self-throttle." Every
other criterion stood — idempotent delegation, the client-facing gate, and the provisioning check
all protect real invariants that fail silently (or unsafely) without them, at MVP's actual scale.

**Business criteria** `PM`:
- [x] The owner sees an internal Ready Issue delegated to the Coding Agent automatically, without
  opening Linear to assign it
- [x] The owner opens the Needs-Your-Call queue and sees every blocked Issue with its specific
  reason, and resolves it (approve-delegate or assign a human) in one action

**Value delivered:**
- **Business value:** Removes the one remaining manual step in the capture→issue→delegate chain;
  the owner's only remaining touch on an internal Ready Issue is reviewing its PR.
- **ROI metric:** Time-to-delegation per internal Ready Issue goes from "whenever the owner next
  opens Linear" to "immediate, within capacity" — direct input into K2 (agent no-rework rate)
  having a clean, comparable sample instead of a schedule-confounded one.

---

### Phase 3: Client loop (minimal)

**Goal:** The owner reviews and sends client-facing communication (question batches, meeting
summaries, progress reports) from inside Cadenza instead of drafting it by hand, and can mark
client replies as answered to close the loop.

**Why this order:** P1, same reasoning as Phase 2 — a human manually drafting/sending client
e-mail is today's status quo and remains fully viable without this phase (§4 Gap Summary); this
phase is what makes K3/K4 fully measurable, not what unblocks K1. **See Q-NB15 (Phase 2's "Why
this order"):** this phase is arguably the stronger candidate to ship *before* Phase 2 given who
pays (agencies billing clients) — it's sequenced second here on cost/risk grounds, not because
its business value is lower; swap the order if the requester weighs client-facing trust above
sequencing cost.

| Story | What ships | Commits |
|-------|-----------|---------|
| US-6.1 | Batch, review, approve, send Client Questions (Gmail draft default, direct-send opt-in) | 6 |
| US-6.2 | Mark a Client Question answered — and reopen it if marked by mistake | 2 |
| US-6.3 | Auto-drafted Meeting Summary review/send, including the same-day-duplicate case | 2 |
| US-6.4 | Manually-triggered Progress Report generation, review, send | 3 |

**Total: 13 atomic commits**
**Workaround:** none needed going forward for the stories this phase ships; the four `docs-only`
grounding risks in **Q-NB13** (Vexa announcement/refusal-detection/upload-ASR, Gmail bounce
signal) are a pre-Phase-4-rollout spike concern, not a Phase 3 scope gap.

**Acceptance criteria:** `DDD writes, PM challenges`

**Domain criteria** `DDD`:
- [x] No `OutboundMessage` is ever auto-approved, regardless of Auto Mode or channel — kept, X4's
  non-negotiable human-in-the-loop guarantee for anything client-facing
- [x] Every `OutboundMessage.recipient_contact_ids` entry has `provisional = false` (a real
  e-mail) at creation time — creation is rejected otherwise, never silently skipped — kept,
  prevents sending to (or silently dropping) an unresolved contact
- [x] `ClientQuestionAnswered` and `ClientQuestionReopened` always set/clear `answered_at`
  together, so K4 (computed live from current field state) is never stale after a correction —
  kept, this is the exact CRITICAL fix from the Phase 2 challenger gate
- [x] `OutboundMessage.delivery_status` must never read `sent` for a message that actually
  bounced — kept, protects the integrity of what K4 is measuring; *how* a bounce is detected is a
  separate, already-logged grounding risk (Q-NB13), not a reason to weaken the field's meaning
- [x] Two `meeting_summary` drafts for the same Client on the same day both surface distinctly in
  the Approval Queue — never silently auto-merged — kept, and free: no dedicated commit, since
  it's the Approval Queue's existing per-item behavior applied to a new `kind`

**PM's challenges to the DDD criteria:** All accepted. Every one of these protects either the
non-negotiable approval gate (X4, the one rule this entire spec never bends) or the correctness
of K3/K4 — the two metrics this phase exists to make measurable. There was nothing here shaped
like premature defense against a mutation MVP doesn't support (contrast with Phase 1's cut); each
criterion guards a real, currently-reachable code path.

**Business criteria** `PM`:
- [x] The owner reviews and sends a batch of client questions without drafting them from scratch
- [x] A Client Contact replies by e-mail and the owner marks the question answered (or corrects a
  mistaken mark) from the Client Comms page
- [x] The owner reviews and sends an auto-drafted Meeting Summary, including when two meetings
  with the same client happen the same day
- [x] The owner triggers and sends a Progress Report for a Project on demand

**Value delivered:**
- **Business value:** Replaces "the owner manually drafts and sends client e-mail from memory"
  with a reviewed, evidence-sourced draft for every client-facing communication, plus a durable
  record of what was asked and answered.
- **ROI metric:** K3 (PM hours saved/week, self-reported) and K4 (client questions closed ≤ 48 h)
  both become fully measurable for the first time — Phases 1–2 can report K1/K2 without this
  phase, but K3/K4 have no instrumentation at all until it ships.

---

### Phase 4 (v2, not phased): Project memory & stale commitments

**Not scored, not committed to MVP.** WF7 is explicitly excluded from this rollout — §4 never
gave it a commit estimate (blocked on **Q-NB6**: how a `Decision` with zero or several spawned
Action Items ever becomes a "fulfilled" `Commitment`), and the semantic cross-meeting matcher
(WF7 edge case 2) is independently flagged as a 5+ external-dependency effort once it is scoped.
Listed here only so the rollout is honest about what MVP does *not* include, not to pretend a
number for it.

### Rollout Summary

```
Phase 1: Capture → Approve → Ready Issue → Merge (the spine)   46 commits   WF1, WF2, WF3, WF5
Phase 2: Capacity-aware auto-delegation                         6 commits   WF4
Phase 3: Client loop (minimal)                                 13 commits   WF6
                                                                ---------
                                                                65 atomic commits total (MVP)
                                                                65 commits for production-ready (Phases 1–3)
Phase 4 (v2, not phased): Project memory & stale commitments   not scored   WF7 — blocked on Q-NB6
```

#### Checklist
- [x] Phases ordered by: business priority × gap score × blocker status
- [x] Each phase delivers a complete, usable increment — no half-done workflows (Phase 1 ships
  with a named manual workaround for what it defers, not a broken WF4/WF6)
- [x] Workarounds documented for high-gap blockers (gap > 3) — Phase 1's manual-assignment
  workaround for deferring WF4
- [x] Total atomic commits estimated per phase `Architect`
- [x] Acceptance criteria per phase: DDD wrote domain criteria, PM wrote business criteria via
  the "what the owner would say" framing already established in Production Readiness `DDD + PM`
- [x] PM challenged the DDD criteria — Phase 1's `project_id` ongoing-consistency check and Phase
  2's atomic-increment guard were cut as premature for MVP's actual scale/scope; every other
  criterion was accepted as protecting a real invariant `PM`
- [x] Business value + ROI metric stated per phase — no artificial phases (K1 for Phase 1, K2's
  clean signal for Phase 2, K3/K4 for Phase 3)
- [x] No artificial phases — every MVP phase maps to one P0 or P1 workflow from §4's Gap Summary;
  WF7 (P2, v2) is excluded rather than padded in
- [x] Phase 4 challenger gate run (fresh subagent): 2 CRITICAL fixed inline (US-1.5 GDPR retention
  sweep, US-2.5 Auto Mode — both stated non-negotiables that had reached zero commits/stories
  anywhere upstream); 4 WARNING — fixed inline (missing Phase 1 AC entries, Q-NB11/Q-NB14
  cross-reference reworded, missing Phase 1 resilience-story business criteria, Phase 2/3
  ordering trade-off made explicit and logged as **Q-NB15**). Full findings in
  `.ai/specs/app-spec-notes/challenger-phase4.md`. MVP total revised 64 → **68 atomic commits**
- [x] **Post-confirmation correction during Phase 5's F1 feature spec:** US-1.3's consent
  mechanism was redesigned after direct research against Vexa's actual API docs found no
  announcement/refusal-detection capability — WF1 re-scored 16→13 (−3), MVP total **68 → 65**.
  Per the two-level contract (handoff reference `references/handoff.md` §5), this is an App Spec
  amendment triggered by a feature spec, dated and named in the Changelog, not a silent edit

---

## 8. Cross-Spec Conflicts `PM`

N/A — this is the first and only App Spec for Cadenza; no sibling specs exist yet to conflict
with. Will be populated once feature specs (Phase 5 handoff) start referencing each other.

---

## 9. Reference App Quality Gate `Architect`

N/A — Cadenza is not a reference/example app for a platform (confirmed standalone, Q8); this
section only applies to apps built to showcase a host platform's capabilities.

---

## 10. Open Questions `PM`

### Open — blocker

_None._ Q15 confirmed below.

### Open — non-blocking (deferred, not invented)

| # | Question | Impact | Owner | Status |
|---|----------|--------|-------|--------|
| Q-NB1 | K2/K3/K4 baselines and targets — measure from the first weeks of real usage rather than guess now | §1.2 | Requester | open, deferred to post-launch |
| Q-NB2 | Hosted pricing unit (seat / meeting-hour / agent environment) | Business model | Requester | open |
| Q-NB3 | Learn from approval edits (per-team calibration) and store edits for it? | Flywheel | Requester | open |
| Q-NB4 | Playbook location: `PLAYBOOK.md` per repo, per Workspace, or both with override | WF3 | Requester | open |
| Q-NB5 | Defaults: Commitment staleness threshold (14 days?) and transcript retention (90 days, drafted above) | WF7 (v2), X1 | Requester | open |
| Q-NB6 | How does a `Decision` with zero or several spawned `ActionItem`s ever become a "fulfilled" `Commitment`? (raised by the Phase 0 challenger gate) | WF7 (v2) domain model | Requester + Architect | open, deferred to WF7 scoping |
| Q-NB7 | `ActionItem.is_client_facing` is reused by WF4 as the auto-delegation gate on top of its original Phase-0 role as the auto-approval gate — same field, two different safety concerns (disclosure vs. unsupervised execution). Fine for MVP's single-user scope; worth a dedicated field if the two ever need to diverge (e.g. an internal-but-security-sensitive item) | WF4, ActionItem (raised by the Phase-1 challenger gate) | Requester + Architect | open, revisit only if divergence is ever needed |
| Q-NB8 | Can US-2.3 (merge-into-existing) be performed on an item still sitting in the Unowned Queue (owner/speaker unresolved)? US-2.2 explicitly blocks *approve* on an unresolved item but says nothing about *merge* — an unresolved item could vanish into `merged_into_existing` without ever being identified, quietly defeating the Unowned Queue's purpose | US-2.2, US-2.3 (raised by the Phase 2 challenger gate, WARNING #4) | Requester | open — recommend blocking merge the same as approve, pending confirmation |
| Q-NB9 | Is reassigning an already-`assigned` Meeting to a different Project supported once extraction has started? `ExtractedItem.project_id` is denormalized — a reassignment after extraction would leave already-created items pointing at a stale Project | US-1.2, §1.4 `ExtractedItem.project_id` (raised by the Phase 2 challenger gate, WARNING #5) | Requester | open — MVP default assumption is reassignment is unsupported once a Meeting is `captured`, pending confirmation |
| Q-NB11 | Two different Ready Issues becoming eligible for auto-delegation near-simultaneously could both read a stale `open_delegated_issue_count` and both pass the capacity gate (a TOCTOU race distinct from the US-4.1/US-4.2 double-delegation race already mitigated) | US-4.1, §1.4 `CapacityPlan` (raised by the Phase 2 challenger gate, WARNING #8) | Requester + Architect | open — low-probability at MVP's single-agent-slot scale; recommend a DB-level atomic increment if it ever surfaces in practice, not pre-built speculatively |
| Q-NB12 | Can a participant revoke consent mid-meeting after initial silence (implied consent) or an earlier explicit grant? US-1.3 only models the initial announcement and a late joiner, not a later objection | US-1.3, §1.4 `Meeting.consent_outcome` (raised by the Phase 2 challenger gate, WARNING #10) | Requester | open — legal/product nuance beyond pure modeling; recommend treating any later explicit objection the same as an initial refusal (stop + discard) until told otherwise |
| Q-NB13 | **Consolidated `docs-only` grounding risks — 4 of 4 now resolved.** (1) Can Vexa's join-announcement wording be configured? **RESOLVED, confirmed no such mechanism exists.** Two rounds of research against Vexa's actual API docs (`docs.vexa.ai/bot-overview`, `/api/bots`, `/concepts`, `/how-to/send-a-bot`, `/user_api_guide`, the GitHub README, and `/security-compliance`) while writing the Meeting Capture & Consent feature spec found: chat-send is explicitly "**Not implemented** — no bot-command (send) backend in the 0.12 core"; the TTS `speak` endpoint "return[s] `404`" in the open-core stack; no participant-join/leave or chat-message event stream exists for Google Meet (chat-as-transcript exists only for Jitsi); and the security/compliance page never mentions consent, disclosure, or GDPR at all. §0/§3/§4/§1.4/§5 US-1.3 redesigned around this: the Member discloses recording verbally themselves (prompted by a Cadenza reminder), the bot's only passive notice is its `bot_name` display label. (2) Does Vexa expose a per-participant refusal signal? **RESOLVED, same evidence — no.** Refusal is now the Member's own manual "discard this meeting" action, not an automated detection; `RecordingConsent` was redesigned from a per-participant log to one Member-reported row per Meeting. (3) Is Vexa's capture bot-join-only? **RESOLVED, confirmed bot-join-only** — moot anyway since the manual-upload fallback is text-only. (4) Does Gmail expose any delivery/bounce signal beyond watching the mailbox for a DSN (WF6/US-6.1, C8)? **RESOLVED while writing Client Communications Loop (F7).** Confirmed directly against Google's own Gmail API docs (`developers.google.com/gmail/api/guides/push`, `/gmail/api/v1/reference/users/watch`): no per-message bounce webhook exists; the real mechanism is `users.watch` (mailbox-level Pub/Sub notification on any change, not per-message) + `users.history.list` (fetch the actual delta) + parsing an inbound Delivery Status Notification from `mailer-daemon@*` for the `X-Failed-Recipients` header — `watch` itself expires within 7 days and needs daily renewal (confirmed, and a missed renewal fails silently). F7's Architecture section designs around this exactly, including the renewal job and the DSN-correlation/false-positive edge case (an unrelated personal bounce landing in the same inbox) | §0 (C1), §3 WF1, §4 WF1 gap rows, §1.4 `RecordingConsent`/`Meeting.consent_outcome`, §5 US-1.3 — all amended; §1.4 `Workspace` (two new fields), F7 spec — item 4 | — | **closed, all 4 of 4** — items 1–3 closed by direct Vexa documentation research, item 4 by direct Gmail API documentation research; the WF1 net effect was a **−3 commit** re-score (16→13), not a cost increase |
| Q-NB15 | **Phase 2/Phase 3 rollout order is a PM judgment call, not a derived fact (raised at the Phase 4 challenger gate):** §7 ships WF4 (internal auto-delegation) before WF6 (client loop) on cost/risk grounds (6 vs. 13 commits, no client-facing blast radius) even though WF6 arguably serves the paying segment's client-trust argument more directly. Confirm the order, or swap Phase 2 and Phase 3 | §7 Phase 2/Phase 3 "Why this order" | Requester | open — not blocking Phase 5 handoff; affects which feature briefs `om-spec-writing` receives first, not the MVP's content |
| Q-NB14 | **Architect checkpoint #2 spike candidates (not confirmed, not blocking):** (1) could Linear's native Triage inbox absorb the Action-Item slice of the Approval Queue UI, shrinking §4 WF2's largest UI line item (US-2.1–2.3); (2) could the Needs-Your-Call Queue's "blocked + why" half be a Linear label/filtered view instead of a dedicated page (US-4.2); (3) does Vexa/Attendee already correlate diarized speakers to calendar participant e-mails, shrinking Speaker Mapping (WF2); (4) does Cyrus's own Linear-Agent-SDK polling loop already self-throttle, making WF4's persisted concurrency count-check (US-4.1) redundant beyond a `daily_review_capacity` gate | §4 WF2/WF4 rows, §6 ladder walk (raised by architect checkpoint #2) | Architect, pre-Phase-4 spike | open — same category as Q-NB13 (vendor-capability claims, not domain decisions); none confirmed, none blocking; full reasoning in `.ai/specs/app-spec-notes/architect-checkpoint2.md` |

### Resolved

| # | Decision | Where it landed |
|---|----------|-----------------|
| Q1 | K1 baseline 24–72 h, target ≤ 1 h | §1.2 |
| Q2 | Capacity model = working hours − calendar events; agent bounded by `min(parallel limit, daily review capacity)` | §1.4 CapacityPlan |
| Q3 | Coding agent = Cyrus | §0 C5 |
| Q4 | Speaker ID = display name + calendar e-mail, confirmed once, remembered | §1.4 SpeakerMapping, X3 |
| Q5 | MVP = single user; data model supports team growth | §2 |
| Q6 | PL+EN mixed input; Issues always in English; client drafts in client language | §0, §1.4 Workspace.default_language |
| Q7 | Docker Compose, TypeScript/Node | §1.1 |
| Q8 | Standalone, not Open Mercato | §0 |
| Q9 | Own Postgres store; Linear is system of record for Issues only | §1.4 |
| Q10 | Scheduler auto-delegates internal Ready Issues within capacity; everything else proposed | §1.3 Delegation, WF4 |
| Q11 | Any explicit refusal → stop recording, discard the whole meeting's audio | §1.4 Meeting.consent_outcome, X1 |
| Q12 | MVP includes: PR loop (i), minimal "mark answered" (ii), manual upload fallback (iii) | §3 WF5/WF6, X2 |
| Q13 | Repo read access is opt-in per Project | §1.4 Project.brief_repo_context_enabled |
| Q14 | Client e-mail: Gmail draft by default, **plus a direct-send option from Cadenza itself** | §0 C8, §1.4 OutboundMessage.channel |
| Q15 | Silence (no explicit grant or refusal) = implied consent, given the bot's clear visible + spoken notice at join | §1.4 `Workspace.consent_silence_policy` default `implied_consent`, `Meeting.consent_outcome` |
| Q-NB10 | A send-API-call failure (OAuth expired, quota, outage) is distinct from a bounce — the original recommendation ("`delivery_status = failed` covers it") didn't survive contact with the full state machine once examined while writing F7: a new `OutboundMessage.status` value, `approved_delivery_failed`, covers it instead (for either channel's delivery action, not just `direct_send`) | §1.4 `OutboundMessage.status`, Client Communications Loop (F7) Data Model |

#### Checklist
- [x] Every question has options, impact, owner, status
- [x] No BLOCKER unresolved before its phase starts — Q1–Q15 all resolved

---

## Production Readiness `PM`

> "Could the agency owner actually run real project delivery on this today?" — not "could an
> external client run a business on it," since Cadenza's workflows are internal operations
> tooling for the owner/team, not a customer-facing product in themselves. A workflow that cannot
> complete end-to-end is a demo, not a feature.

| Workflow | Deployable | Blocker | What the owner would say |
|----------|-----------|---------|---------------------------|
| WF1 | **Yes** | None structural. The two Vexa `docs-only` risks are **resolved**: direct research against Vexa's open-core API docs during the F1 feature spec confirmed no announcement/refusal-detection capability exists, so consent is now Member-mediated (verbal disclosure + a manual discard action) rather than a bot wrapper — this is cheaper, not riskier, than the original design, since it no longer depends on an unconfirmed vendor feature. The GDPR scheduled retention sweep (US-1.5) now has a named story and gap-matrix row — fixed at the Phase 4 challenger gate, where it surfaced as a stated non-negotiable with zero commits anywhere | "The bot joined with a clear 'recording' name, I announced it myself like I always should have, and I got a transcript — or a clear reason it didn't happen. And I know my clients' recordings actually get deleted on schedule, not just in theory." |
| WF2 | **Yes** | None — extraction failure now has a named owning story (US-2.4) and gap-matrix row, closing the "silent zero-item meeting" risk flagged since Phase 1. Auto Mode (US-2.5) likewise now has a named story and gap-matrix row — same Phase 4 finding as WF1's retention sweep | "My meeting notes were already triaged into a queue within minutes, each one showing exactly what was said — and if extraction ever fails, I'm told, not left guessing. My purely internal notes-to-self don't even need my approval if I've turned that on." |
| WF3 | **Yes**, with one precondition | A Project needs a configured Playbook before its first meeting is assigned (onboarding step, not a runtime blocker) | "The Linear task already had acceptance criteria and a branch name — I didn't write any of it." |
| WF4 | **Yes** (right-sized to a concurrency gate) | None | "The agent picked up the next task itself; when it couldn't, I knew exactly why." |
| WF5 | **Yes** | `ci_plus_agent_reviewer` is domain-blocked until that capability ships (intentional — prevents the WF5 deadlock, not a gap) | "I reviewed and merged the PR, and the task closed itself." |
| WF6 | **Yes**, minimal | Answer-tracking is manual by design (Q12ii); not a blocker, a stated MVP boundary. Meeting Summary and Progress Report now have owning stories (US-6.3/US-6.4) and gap-matrix rows — previously only the Client Question batch was storied | "The client got a summary, a progress report when I asked for one, and my questions — and I knew who still owed me an answer." |
| WF7 | **No — not this phase** | Entire workflow is v2 by design; `Decision`-fulfillment path (Q-NB6) must resolve before it can even be scoped | n/a |

#### Checklist
- [x] Each workflow assessed: deployable or not, with the specific blocker (or "none")
- [x] "What would the owner say?" framed in Cadenza's actual domain (internal ops tool, not a client-facing product)
- [x] No MVP workflow stops midway — every WF1–WF6 edge case found during the Phase-1 challenger gate now has a named, visible exit, not a silent stall

---

## Next steps

Phase 0: **done and confirmed** — 10 CRITICAL challenger findings fixed inline (full findings
in `.ai/specs/app-spec-notes/challenger-phase0.md`); all Open Questions Q1–Q15 resolved.

Phase 1 (§3 Workflows, §3.5 UI Architecture, §4 Gap Analysis, §4.5 Module Architecture,
Production Readiness): **done.** Workflows challenger-gated (5 CRITICAL fixed inline, full
findings in `.ai/specs/app-spec-notes/challenger-phase1.md`); gap matrix architect-checkpointed
(WF1/WF3/WF4 re-scored down, WF6 re-scored up, WF4's business priority lowered from P0 to P1 —
full findings in `.ai/specs/app-spec-notes/architect-checkpoint1.md`). One new non-blocking
question logged (Q-NB7). MVP total: ≈ 57 atomic commits across WF1–WF6.

Phase 2 (§5 User Stories, Cross-Story Impact Matrix, §6 User Story Gap Analysis): **done.**
25 stories written across WF1–WF7 plus 2 default/demo stories, each with happy/alternate/failure
paths and an identity checkpoint. Challenger-gated (fresh subagent, scope limited to §1.3/§1.4
context + §5 + the matrix): **3 CRITICAL, fixed inline** — US-6.2's answer-correction now fires
`ClientQuestionReopened` so K4 and the (v2) `Commitment.fulfilled` flag don't go stale after a
correction; US-2.4 closes WF2's previously-unstoried extraction-failure risk; US-6.3/US-6.4 give
the Meeting Summary and Progress Report `OutboundMessage` kinds the stories (and gap-matrix rows)
they never had despite existing in the domain model since Phase 0. 2 of 7 WARNINGs fixed inline
(a missing matrix row for the US-3.2↔US-4.1 stale-precondition interaction; failure paths added to
the previously happy-path-only US-0.1/US-0.2 demo-seed stories); the remaining 5 WARNINGs logged
as non-blocking Open Questions (Q-NB8–Q-NB12, §10) rather than resolved by invention. Full findings
in `.ai/specs/app-spec-notes/challenger-phase2.md`. The two new/expanded gap-matrix rows pushed
the MVP total from ≈57 to **≈64 atomic commits** (WF2 +2, WF6 +3, seed/demo +2).

Phase 3 (§6 User Story Gap Analysis — capability-ladder mapping, gap matrix #2, architect
checkpoint #2): **done.** Every one of the ~25 stories in §5 walked through the 5-rung capability
ladder from §0 (existing feature → config → extension point → Cadenza orchestration → new domain
code), stopping at the first match; no `platform.repo` is configured (Cadenza integrates external
SaaS/OSS, not a host framework — Q8), so nothing could be grounded against a validated checkout —
every mapping stays `docs-only` exactly as in §0/§4, consolidated as **Q-NB13** rather than
re-stated per row. The ladder walk re-confirmed Phase 1/checkpoint-1's scoring rather than finding
a new re-scoring opportunity — MVP total unchanged at ≈64 commits. Architect checkpoint #2 (fresh
subagent, App Spec + §0 catalog only): 3 unconfirmed "missed capability" candidates (strongest:
Linear's native Triage inbox might absorb part of the Approval Queue UI) and 2 unconfirmed
"overengineered" candidates (strongest: Cyrus's own polling loop might make WF4's concurrency
count partly redundant) — none blocking, consolidated as **Q-NB14**. Full findings in
`.ai/specs/app-spec-notes/architect-checkpoint2.md`.

Phase 4 (§7 Phasing & Rollout): **done.** Three MVP rollout phases defined — Phase 1 "the spine"
(WF1+WF2+WF3+WF5, the one chain with no practical workaround), Phase 2 (WF4, auto-delegation,
a cheap fast-follow), Phase 3 (WF6, client loop) — plus WF7 visibly deferred as a v2, not-phased,
not-scored Phase 4(v2). Acceptance criteria written by role reversal per phase (DDD invariants,
PM challenge/cut) and challenger-gated (fresh subagent): **2 CRITICAL, fixed inline** — two
stated MVP non-negotiables (the GDPR scheduled retention/deletion sweep, and Auto Mode
auto-approval) had reached zero commits, no story, and no gap-matrix row anywhere upstream
despite being fully specified in the domain model since Phase 0; both got new stories (US-1.5,
US-2.5), new gap-matrix lines, and a place in Phase 1. 4 WARNINGs, all fixed inline (two missing
Phase 1 AC entries restored; the Q-NB11 PM-cut reasoning reworded and cross-referenced to Q-NB14;
Phase 1's resilience-story business criteria added; the Phase 2/Phase 3 rollout-order trade-off
made explicit and logged as **Q-NB15**, since it's a judgment call the requester may want to
override, not a defect). Full findings in `.ai/specs/app-spec-notes/challenger-phase4.md`. MVP
total revised 64 → **≈68 atomic commits** (WF1 +2, WF2 +2).

Phase 5 (confirm + hand off): **done.** The requester confirmed the App Spec on 2026-12-06
("Działaj sam" — proceed independently rather than reviewing the full document first). Decomposed
into 7 feature briefs in §7 rollout order (full table in the Changelog below), each written to
`.ai/specs/briefs/`. `om-spec-writing` was invoked one feature at a time, in rollout order —
**all 7 are now written** (9 documents, counting the F1/F3 splits), each independently reviewed by
a fresh-context subagent per the skill's mandatory gate; see the Changelog for the per-feature
findings and the final status table.

---

## Changelog

### 2026-12-06 — WF1 consent mechanism redesigned after direct Vexa API research

A follow-up to the entry below, at the requester's instruction to check Vexa's documentation
more thoroughly rather than rely on a generic web search. Direct fetches of Vexa's actual API
reference pages (`docs.vexa.ai/bot-overview`, `/api/bots`, `/concepts`, `/how-to/send-a-bot`,
`/user_api_guide`, the GitHub README, and `/security-compliance`) confirm, with specific quoted
text: chat-send is "**Not implemented** — no bot-command (send) backend in the 0.12 core"; the
TTS `speak` endpoint "return[s] `404`" in the open-core stack; there is no participant-join/leave
or chat-message event stream for Google Meet (chat only reaches the API as a transcript segment,
and only on Jitsi); and the security/compliance page never mentions consent, disclosure, or GDPR.

**Conclusion: Vexa has no capability, documented or hidden-but-planned, to announce recording or
detect a refusal inside a meeting.** This was the original assumption behind §0 C1, §3 WF1, §4's
"Bot joins, announces consent" / "Per-participant consent capture" rows, §1.4's
per-participant `RecordingConsent` entity, and §5 US-1.3 — all now amended:

- **§0 C1:** no longer claims a consent/announcement capability for Vexa.
- **§3 WF1 journey + edge case 3:** the Member discloses recording verbally themselves (prompted
  by a Cadenza reminder); an objection is handled by the Member manually clicking "discard this
  meeting" — never an automated bot-side detection.
- **§1.4 `RecordingConsent`:** redesigned from a per-participant response log (which had nothing
  to populate it from) to one Member-reported row per Meeting (`announcement_method`,
  `objection_reported`, `objection_reported_by/at`, `objection_note`).
- **§4 WF1 gap matrix:** "Bot joins, announces consent" (2) + "Per-participant consent capture"
  (2) replaced by "Bot joins with a self-identifying name + Member reminder" (1); "Discard-on-
  refusal cascade" renamed "Discard-on-manual-objection cascade" (unchanged cost, 2). **Net −3
  commits.**
- **§5 US-1.3:** rewritten — the owner, not the participant, is now the story's primary actor.
- **§6 ladder walk:** US-1.3's row updated; the Phase-3 revised total gets a third supersession
  note.
- **§7 Phase 1 / Rollout Summary:** commit counts updated throughout.
- **§10 Q-NB13:** items 1–3 marked resolved by direct documentation research (not a vendor claim
  or a generic search); only item 4 (Gmail bounce detection) remains open.

**MVP total: 68 → 65 atomic commits.** This is a correction found cheaper, not more expensive,
than originally scoped — the redesigned mechanism needs less new code than the unbuildable one it
replaces, precisely because it stops trying to wrap a vendor capability that doesn't exist.

### 2026-12-06 — Stale gap-matrix row fixed while writing the F1 feature spec

While writing the Meeting Capture & Consent feature spec (`om-spec-writing`, Phase 5), a live web
search against Vexa's public API docs (`docs.vexa.ai`) confirmed Vexa is live-join-only (no
file-upload transcription endpoint) and found §4 WF1's "Manual upload fallback" row still showed
its **pre**-architect-checkpoint-#1 estimate (4 commits, "new + external ASR") even though
checkpoint #1 had already decided MVP accepts a **text**-only upload (1 commit, no ASR) — a
display bug no challenger gate had caught since the row's number was never re-synced with the
decision. Fixed: row corrected to 1 commit; WF1's stated total (16) was already computed assuming
the correct value, so no total changes anywhere else. Q-NB13 updated: item 3 (bot-join-only vs.
upload diarization) is now **resolved**; items 1 and 2 (announcement configurability,
refusal-detection) remain open — the same search found no documented Vexa consent/chat mechanism
at all, which if it holds up under a direct look at Vexa's own API reference (not a generic web
search) pushes US-1.3 toward a fully bespoke in-meeting announcement built on whatever generic
bot-chat capability Vexa exposes, not a vendor-native consent feature.

### 2026-12-06 — F1's feature spec split into 3 specs at review

While writing F1's feature spec, a fresh-context review (required by `om-spec-writing`'s own
scope-cohesion rule — "an author cannot adversarially re-read their own spec") found that F1's
own Phasing section admitted US-1.4 (manual upload) and US-1.5 (retention sweep) each pass the
"would it function without the others?" test, and neither has anything to do with consent, the
spec's actual subject. Split into three specs, all landing in `.ai/specs/`:

- `2026-12-06-cadenza-meeting-capture-consent.md` — US-1.1–1.3 (calendar, assignment, bot
  capture + the redesigned consent mechanism)
- `2026-12-06-cadenza-manual-transcript-upload.md` — US-1.4, `Extends:` the above for schema
- `2026-12-06-cadenza-transcript-retention-sweep.md` — US-1.5, `Extends:` the above for schema

This does not change F1's atomic-commit total or its place in §7 Phase 1 — it only changes how
many spec *documents* that one App-Spec-level feature produced. The App Spec's own feature cut
(F1–F7) is a planning-level grouping; `om-spec-writing`'s scope-cohesion rule operates one level
down and can subdivide further without re-opening Phase 5's decomposition.

### 2026-12-06 — App Spec confirmed; decomposed into 7 feature briefs

The requester confirmed the App Spec (Phases 0–4 complete, 4 challenger gates + 2 architect
checkpoints, all CRITICAL findings fixed inline, Q1–Q15 resolved, Q-NB7–Q-NB15 logged
non-blocking). Cut into 7 independently-deployable features along §7's 3 rollout phases, each
tested against "would it function without the others?": WF6's four stories (US-6.1–6.4) stayed
one feature rather than splitting, since US-6.3/US-6.4 both depend on the `OutboundMessage`
approval/channel mechanism US-6.1 builds — splitting them would leave half a feature unable to
ship standalone.

| Feature | Phase | Draws on | Gap (atomic commits) | Brief |
|---|---|---|---|---|
| F1 — Meeting Capture & Consent | 1 | WF1, US-1.1–1.5, §1.4 `Meeting`/`Transcript`/`Segment`/`RecordingConsent`, §3.5 Meetings list | 13 (was 16 — re-scored during this feature's own spec, see Changelog) | `.ai/specs/briefs/2026-12-06-cadenza-meeting-capture-consent.md` |
| F2 — Extraction & Approval Queue | 1 | WF2, US-2.1–2.5, §1.4 `ExtractionRun`/`ExtractedItem`/`SpeakerMapping`, §3.5 Approval Queue | 18 | `.ai/specs/briefs/2026-12-06-cadenza-extraction-approval-queue.md` |
| F3 — Agent-Ready Issue Creation | 1 | WF3, US-3.1–3.2, §1.4 `IssueBrief`/`Playbook`, §4.5 Issue Authoring module | 9 | `.ai/specs/briefs/2026-12-06-cadenza-agent-ready-issue-creation.md` |
| F4 — PR Loop to Gated Merge | 1 | WF5, US-5.1, §1.4 `Issue` PR fields, native C4/C7 | 4 | `.ai/specs/briefs/2026-12-06-cadenza-pr-loop-gated-merge.md` |
| F5 — Seed & Demo Data | 1 | US-0.1/0.2, spans all Phase 1 entities | 2 | `.ai/specs/briefs/2026-12-06-cadenza-seed-demo-data.md` |
| F6 — Capacity-Aware Auto-Delegation | 2 | WF4, US-4.1–4.2, §1.4 `CapacityPlan` | 6 | `.ai/specs/briefs/2026-12-06-cadenza-capacity-aware-delegation.md` |
| F7 — Client Communications Loop | 3 | WF6, US-6.1–6.4, §1.4 `OutboundMessage` | 13 | `.ai/specs/briefs/2026-12-06-cadenza-client-communications-loop.md` |

**Order within Phase 1:** F1 → F2 → F3 → F4 → F5. F5 ships last in the phase since its demo-data
success criteria (US-0.2) need entities from F1–F4 to be meaningful, even though its own cost is
trivial and it could ship earlier for a thinner demo if sequencing pressure demands it.

### 2026-12-06 — F2 spec written; one load-bearing cross-spec gap found and fixed at review

Wrote the Extraction & Approval Queue feature spec. At the mandatory Open Questions gate, the
requester kept all five WF2 stories (US-2.1–2.5) as one document (Q1: confirmed) rather than
splitting off Auto Mode the way F1 split off its two independent stories, and confirmed the Unowned
Queue should block merge the same way it already blocks approve (Q2, resolving the App Spec's own
Q-NB8).

A fresh-context review (the same adversarial step that found F1's issues) caught one **critical**
cross-spec gap: the design assumed Cadenza already holds a persisted Meeting attendee list from the
Meeting Capture feature, but that spec's `Meeting` entity has no such field — it was never written
down anywhere. Fixed by having this feature call a new `CalendarAdapter.getAttendees()` method on
demand instead (one more method on the already-sanctioned C2 extension point), rather than
reaching back to amend a sibling spec. Also added, at the same review: a concrete `LlmAdapter`
request/response contract (previously only an informal aside, and the exact contract F7 will need
to reuse); an explicit distinction between an LLM API error and a structurally malformed/
unparseable LLM response (previously silently conflated); a `ReopenItem` action (there was no
correction path at all for a misclick on approve/edit/merge/auto-approve); and a risk note that
sending transcript content to a third-party LLM provider is its own GDPR-relevant data flow,
distinct from the already-reviewed internal-logging risk.

One finding was surfaced but deliberately **not** acted on unilaterally: the reviewer disagreed
with keeping Auto Mode (US-2.5) bundled into this spec rather than split out, on the same
independence test F1 used. Since the requester had already weighed exactly that trade-off at the
Q1 gate and chosen to keep it bundled, this is reported back as a flagged disagreement for the
requester to revisit, not silently overridden — see the feature spec's own follow-up.

This session's web-fetch tooling was denied by the runtime (non-interactive permission mode), so
unlike F1 (which re-grounded its design against live Vexa docs), two `docs-only` claims in this
feature's brief (Linear Triage's exact scope; whether Vexa itself correlates speakers to calendar
identity) could not be freshly verified. The second is moot by design (Cadenza does its own
Calendar-based speaker matching, never routing through Vexa for that). The first is carried forward
as a new non-blocking question, **Q-NB16**, in the feature spec itself.

### 2026-12-06 — F3 spec written, split in two at review; a cross-spec prerequisite gap surfaced

Wrote the Agent-Ready Issue Creation feature spec. At the gate, the requester kept US-3.1/US-3.2
bundled (Q1: a) and chose `workspace_setting` as the only Playbook source for MVP (Q2: a,
resolving the App Spec's own Q-NB4) — `repo_file` stays modeled for v2, not built now.

The first draft also bundled Playbook CRUD into this spec ("the first feature to need it"). A
fresh-context review rejected that reasoning: Playbook management has no technical dependency on
brief-drafting, and is in fact a **precondition** the Meeting Capture & Consent spec already needed
— its `AssignMeeting` contract has been rejecting assignment on a missing Playbook since Phase 1,
with nothing anywhere that actually builds one. Split out to a new spec,
`.ai/specs/2026-12-06-cadenza-project-playbook-setup.md` — not one of the App Spec's original
seven features, discovered only once a feature spec actually needed to read what it assumed
existed. Sequenced as a prerequisite alongside F1, not strictly after it, despite being discovered
while writing F3.

The same review also caught, in what remained of F3's own scope: an idempotency claim
("check `tracker_issue_id` isn't set before retrying an Issue-sync") that doesn't survive the real
failure mode — Linear creates the Issue but the success response is lost, leaving the local row
looking like it never succeeded. Fixed with an actual idempotency-key contract (search-before-
create, not a local null-check). Also fixed: an invented `RepoSearchAdapter` abstraction where the
App Spec deliberately treats GitHub code-search as a direct call, no named adapter (re-aligned to
match); an unspecified Playbook-template-to-Linear-issue-body rendering step (now a concrete
placeholder-substitution contract); and an unaddressed race between editing a Playbook and a brief
sitting `rejected` mid-completion (resolved: re-evaluation always reads the Playbook's current
state, not a draft-time snapshot).

### 2026-12-06 — F4 spec written; a cross-system timestamp assumption replaced before it shipped

Wrote the PR Loop to Gated Merge feature spec — the cheapest in the whole App Spec, and the first
with no Open Questions gate at all (a single story, nothing to bundle-test for scope cohesion, and
its one named unknown — webhook idempotency — was an engineering question, not a product decision).

**A real cost correction surfaced immediately, before any review ran:** the brief's own gap-matrix
line scored a "Review Gate deadlock guard" as this feature's one genuinely new piece of domain
code — but that guard (rejecting `Playbook.review_gate_rule = ci_plus_agent_reviewer` unless
`agent_reviewer_capability_enabled = true`) was already built, as `Project Playbook Setup`'s own
invariant on the entity the field actually lives on, discovered necessary while writing F3. WF5
re-scored from 4 → **3** atomic commits.

**The mandatory fresh-context review then found a genuine design flaw, not just a documentation
gap:** the first draft's webhook-idempotency mechanism ("last-write-wins by the event's own
timestamp") asserted Linear's webhook payload carries a reliable per-PR-event timestamp, without
ever confirming that — the same kind of unverified vendor claim F1 and F2 each caught and
re-grounded in their own areas, except this session's tooling couldn't re-fetch Linear's docs live
either (network access denied throughout this session; see each affected spec's own Risks note).
Rather than ship on that assumption, the mechanism was redesigned around forward-only per-PR state
transitions (`none → open → {merged | closed_without_merge}`) — needs nothing from the webhook
payload but the event type and which PR it names, both unambiguous, so the redesign is strictly
more robust, not a workaround. The same review also caught: a single Issue-level state field
couldn't represent two independent PR timelines once a second ("conflicting") PR exists — split
into two independently-tracked state fields; a referenced `Issue.delegated_at` field that the
Agent-Ready Issue Creation spec never actually defines — corrected to the three fields that spec
does define; a complete-non-delivery failure mode (not just reordering) with no mitigation — added
a reconciliation sweep; and an unnamed trigger for F6 to notice a re-queued Issue — added an
explicit `IssueAbandoned` event. Second-PR conflict detection was also split into its own Phase 2,
since — unlike the Review Gate guard question — it genuinely passes the "would it function without
the others?" test the core mirroring/re-queue loop doesn't.

### 2026-12-06 — F5 spec written; a non-existent-spec attribution and an unbuildable precondition scan fixed at review

Wrote the Seed & Demo Data feature spec — no Open Questions gate (US-0.1/US-0.2 trivially pass the
bundling test; every other named unknown was already resolved by the App Spec itself). Before any
review ran, this spec itself identified that US-0.2's success criteria reference an
`OutboundMessage` entity whose table doesn't exist until F7 ships, and deferred that row explicitly
rather than inventing a schema for an entity this feature doesn't own — consistent with the brief's
own stated non-goal.

The mandatory fresh-context review then found one **critical** issue: the first draft's "delegated"
Issue example cited `Issue.assignee_type`/`assignee_id`/`delegation_blocked_reason` as "F3/F4's"
fields, but Agent-Ready Issue Creation explicitly leaves them unwritten for F6 (Capacity-Aware
Auto-Delegation) to populate — and F6 is still only a brief, with no spec or built logic yet. Fixed
by stating explicitly that this feature already bypasses every other feature's service layer by
design (it writes valid end-states directly, never replaying `MeetingCaptured`/`ItemApproved`/
`IssueReady`), so seeding this field combination needs no F6 spec to exist — it only needs to keep
satisfying the data layer's own invariants, which the fix now states and the seeded row now
satisfies (`Project.coding_agent_provisioned = true`; `IssueBrief.dor_status = ready`).

One **high** finding: the original precondition check ("scan every row for a 'Demo' marker") is
unbuildable as stated — most seeded entities (`Transcript`, `Segment`, `ExtractionRun`,
`SpeakerMapping`, `RecordingConsent`, `IssueBrief`, `Issue`) have no name field to carry a marker,
and in MVP none of them is created independently of a `Project` anyway. Fixed by scoping the scan to
`Project`/`Client` only — the two entities an owner can actually name through the real product —
with everything else trusted transitively via its FK chain to a marked Project. Also fixed at the
same review: the Architecture diagram and dataset table only ever showed Issue examples with no
real `delegation_blocked_reason` set, missing the one state the Needs-Your-Call Queue actually cares
about (added a third, genuinely-blocked example); an under-specified `client_question` row left
`client_contact_id` resolution ambiguous (made explicit); an unstated `review_gate_rule` value on
the demo Playbook (set to `human_approval`, the only legal value while
`agent_reviewer_capability_enabled` defaults `false`); and an Implementation Plan step that bundled
two different query shapes — a trivial Workspace-existence probe and a Project/Client marker scan —
into one test (split into two separately-testable steps, 1a/1b).

### 2026-12-06 — F6 spec written; abandoned-Issue re-delegation and a manual-override invariant gap fixed at review

Wrote the Capacity-Aware Auto-Delegation feature spec — no Open Questions gate (US-4.1/US-4.2
trivially pass the bundling test; splitting them would leave one half non-functional alone). Before
any review ran, this spec itself found a scope gap no earlier spec covered: the gate's own two
settings inputs (`Project.coding_agent_parallel_limit`/`coding_agent_provisioned`,
`Member.daily_review_capacity`) had no editing UI anywhere written so far — unlike F3's Playbook-CRUD
gap, this one has exactly one consumer (this feature), so it's built here inline rather than split
out.

The mandatory fresh-context review found **two critical** issues:

1. **Abandoned-Issue re-delegation was architecturally broken.** PR Loop to Gated Merge's
   `PRClosedWithoutMerge` reaction resets an abandoned Issue's `assignee_type`/`assignee_id`/
   `delegation_blocked_reason` to `none`/`null`/`none` — but never touches `delegated_at` (a field
   only this spec writes, so that spec was never responsible for it). The abandoned Issue then
   carried a stale `delegated_at` forward, which this spec's own "set at most once" idempotency guard
   would have read as already-delegated, permanently blocking that Issue from ever being
   re-delegated after its first abandonment — and separately, `sweepProject` (scoped to
   `over_capacity`-blocked Issues) never includes the abandoned Issue at all, since it's reset to
   `none`, not `over_capacity`, so nothing ever re-evaluated it. Fixed by having this spec's own
   `IssueAbandoned` reaction reset `delegated_at = null` on the named Issue (an ownership correction,
   not a duplicate of PR Loop's reaction) and directly call `evaluate` on it, in addition to
   `sweepProject` for the rest of the Project. `delegated_at`'s idempotency guard is now explicitly
   scoped "per delegation episode."
2. **The manual override path silently bypassed two-thirds of the delegation invariant.**
   `ResolveDelegation`'s `delegate_to_agent` action re-checked only `coding_agent_provisioned`,
   skipping the DoR-ready and owner-resolved legs that `evaluate` itself re-validates defensively —
   an owner could click "delegate to agent" on an Issue sitting in Needs Your Call for
   `dor_not_ready` or `owner_unresolved` and hand the coding agent a brief the system itself knows is
   incomplete. Fixed: `delegate_to_agent` now re-runs all three invariant legs, overriding only the
   capacity gate (the one leg a manual override is actually for).

**Three high findings, also fixed:** the TOCTOU-race risk note claimed the two-Issues-race was
"self-correcting" — it isn't (nothing ever re-examines an Issue once `delegation_blocked_reason =
none`, so at `agent_slot_limit = 1` this is sustained over-delegation, not a blip); rewrote Risks to
state that honestly rather than build new mitigation for it. The one external write this spec makes
(`TrackerAdapter.assignIssue`) had no failure handling at all; added `delegation_blocked_reason =
delegation_write_failed` (new enum value, App Spec amended above) with a manual retry, and the
write-ordering rule (Linear mutation before any local write, same transaction) that makes retrying
always safe without needing an idempotency key. `assign_member` had no guard against a concurrent
auto-delegation landing first; added the same `delegated_at` pre-write check the auto-path already
had.

**Two medium findings fixed:** `UpdateCapacitySettings`'s single combined endpoint left "both IDs,"
"neither ID," and mismatched field/ID combinations unspecified — split into
`UpdateProjectCapacity`/`UpdateMemberCapacity`. No atomicity contract existed between the
`CapacityPlan` audit row and the `Issue` fields a single evaluation writes — now one DB transaction,
removing the ambiguity rather than designing a recovery rule for it.

Scope-cohesion judgment calls the review was asked to check — bundling US-4.1/US-4.2, and building
the settings UI here rather than splitting it out — both held up against the written sibling specs.

### 2026-12-06 — F7 spec written; two Gmail vendor-capability questions resolved by live research, two state-machine gaps fixed at review

Wrote the Client Communications Loop feature spec — no Open Questions gate (US-6.1–6.4 share one
`OutboundMessage` aggregate, one approval gate, one channel mechanism; splitting any story out
would leave it non-functional alone). Unlike every prior feature's Risks section, this session had
live web access: researched Gmail's actual API docs directly rather than carrying the two named
`docs-only` unknowns forward. **Q-NB13 #4** (does Gmail expose any delivery/bounce signal beyond
"watching the mailbox") resolved: no per-message webhook exists; the real mechanism is
`users.watch` (mailbox-level Pub/Sub notification) + `users.history.list` (fetch the delta) +
parsing an inbound Delivery Status Notification — confirmed against Google's own
`developers.google.com/gmail/api/guides/push` and `users.watch` reference docs, not a generic
claim. **Q-NB10** (does a send-API-call failure get conflated with a bounce) resolved for real,
not by confirming the brief's own guess: `delivery_status = failed` turned out not to work once
checked against the full state machine (it's only meaningful once a message reaches a channel's
terminal status), so a new `OutboundMessage.status` value, `approved_delivery_failed`, was added
instead (App Spec amended, §1.4).

The mandatory fresh-context review found **two critical** issues in the grounded design itself —
confirming that resolving a vendor question correctly doesn't guarantee the design built on top of
it is complete:

1. **No idempotency guard on `direct_send` retries — a real double-send risk.** If a send's
   outcome was ambiguous (client-side timeout, a crash between Gmail accepting the send and the
   local write committing), clicking "retry delivery" would call `messages.send` a second time with
   identical content — Gmail has nothing to deduplicate against, so the client would receive two
   copies of the same e-mail. Fixed the same way Agent-Ready Issue Creation closed the identical
   class of bug for `createIssue`: every `direct_send` embeds a stable `X-Cadenza-Outbound-Id`
   marker, and `EmailAdapter` always searches `SENT` for that marker before ever calling
   `sendMessage` — a prior success is detected and adopted, never resent. This also required a new
   persisted field, `OutboundMessage.channel_message_id` (App Spec amended), which the
   bounce-correlation design needed anyway (see finding 2).
2. **The Risks section overclaimed owner-visibility and downplayed the actual exposure.** The
   original draft said a message stuck at `delivery_status = sent` because the watch-renewal
   pipeline silently broke was "not an incorrect status" — it is, per WF6 edge case 2's own
   invariant, if the message genuinely bounced. It also claimed the existing Integrations
   OAuth-status display already covered this failure mode, which it doesn't (OAuth validity and
   the renewal job actually running are independent). Fixed: the risk is now named honestly, and
   `Workspace.gmail_bounce_watch_expires_at` (already persisted) is surfaced on the Integrations
   page as the one real signal — no new field, no new job, just not hiding a value already there.

**Four high findings, also fixed:** nothing persisted Gmail's own sent-message id, so the
correlation design's own preferred strategy (Message-ID threading) was structurally unbuildable as
scoped — fixed by the same `channel_message_id` field above. Architecture referenced a
per-Project `direct_send` "enablement" this spec never actually builds (only a per-message channel
choice exists) — the trigger condition for watch registration was corrected to match what's
actually built, and the per-Project default was named as a deferred, cheap v2 convenience rather
than silently assumed. A fixed 24 h correlation window would have discarded a genuinely late (but
real) bounce DSN identically to unrelated mailbox noise — redesigned to match on `sent_at ≤ DSN
date` with no expiry, so a `sent` message stays eligible for correlation indefinitely rather than
falsely timing out. No ordering was stated between watch registration and the very first
`direct_send` — fixed by making registration a synchronous precondition of the send itself.

**Two medium findings fixed:** nothing prevented the same `client_question` from being batched
into two separate `OutboundMessage`s (a double-click, two open tabs) — `CreateOutboundMessage` now
rejects a selection already pending elsewhere. The `LlmAdapter.draftSummary`/`draftProgressReport`
contracts were one-line signatures, well short of the rigor Extraction & Approval Queue's own
`LlmAdapter.extract` contract set — both given explicit typed request/response schemas.

**Scope-cohesion judgment, surfaced rather than decided:** the reviewer flagged the Gmail
bounce-detection pipeline as a plausible standalone spec (it has no dependency on which
`OutboundMessage` kind triggered a `direct_send`, and the base feature is explicitly designed to
keep working with it absent). Left bundled, closer to F6's inline settings-UI addition than to F1's
genuinely-independent-entry-point split — noted in F7's own Risks for the requester rather than
silently decided either way.

| Feature | Spec status |
|---|---|
| F1a — Meeting Capture & Consent (US-1.1–1.3) | written: `.ai/specs/2026-12-06-cadenza-meeting-capture-consent.md` |
| F1b — Manual Transcript Upload (US-1.4) | written: `.ai/specs/2026-12-06-cadenza-manual-transcript-upload.md` |
| F1c — Transcript & Retention Sweep (US-1.5) | written: `.ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md` |
| F2 — Extraction & Approval Queue (US-2.1–2.5) | written: `.ai/specs/2026-12-06-cadenza-extraction-approval-queue.md` |
| F3a — Project Playbook Setup (new, split out of F3 at review — prerequisite, not sequenced after F1/F2) | written: `.ai/specs/2026-12-06-cadenza-project-playbook-setup.md` |
| F3b — Agent-Ready Issue Creation (US-3.1–3.2) | written: `.ai/specs/2026-12-06-cadenza-agent-ready-issue-creation.md` |
| F4 — PR Loop to Gated Merge (US-5.1) | written: `.ai/specs/2026-12-06-cadenza-pr-loop-gated-merge.md` |
| F5 — Seed & Demo Data (US-0.1/0.2) | written: `.ai/specs/2026-12-06-cadenza-seed-demo-data.md` |
| F6 — Capacity-Aware Auto-Delegation (US-4.1/4.2) | written: `.ai/specs/2026-12-06-cadenza-capacity-aware-delegation.md` |
| F7 — Client Communications Loop (US-6.1–6.4) | written: `.ai/specs/2026-12-06-cadenza-client-communications-loop.md` |

**All 7 features (9 documents, counting the F1/F3 splits) are now specced.** This closes the
`om-spec-writing` decomposition `om-app-spec-writing` handed off after Phase 5 confirmation.
