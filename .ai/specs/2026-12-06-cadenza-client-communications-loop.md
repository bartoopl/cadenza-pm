# Client Communications Loop

## 📝 TLDR

Once Issues are flowing, the client still needs a human-drafted summary, a batch of questions, or
a progress update — today written from scratch each time. This feature batches/drafts all three
`OutboundMessage` kinds (`client_questions_batch`, `meeting_summary`, `progress_report`) through
one approval-gated mechanism (Gmail draft by default, direct-send opt-in), and tracks whether a
question got answered. ROI: makes K3 (PM hours saved) and K4 (client questions closed ≤ 48 h)
measurable for the first time — Phases 1–2 can report K1/K2 without this feature, but K3/K4 have
zero instrumentation until it ships.

**No Open Questions gate.** US-6.1–6.4 share one aggregate root (`OutboundMessage`), one approval
gate, one channel mechanism — splitting any of them out would leave the split half unable to ship
standalone (the brief's own "Agreed direction," confirmed against every sibling entity: `kind` is
the only thing that varies). Every other named unknown in the brief's own "Resolved unknowns"
table is already closed by the App Spec. The two genuinely open items — Q-NB10 (send-API-call
failure vs. bounce) and Q-NB13 #4 (does Gmail expose a delivery/bounce signal beyond watching the
mailbox) — are **resolved while writing this spec**, not carried forward or asked of the user: see
Architecture (grounded against Gmail's actual API docs, not a vendor claim) and Data Model (a
schema gap Q-NB10 implied but didn't quite name).

## 📝 Problem Statement

Every client-facing artifact today is either written from scratch (a summary, a progress update)
or batched ad hoc over Slack/e-mail (questions) — no approval trail, no delivery-outcome tracking,
no answered/unanswered state. Removing the drafting effort is this feature's value; the approval
gate and delivery tracking are what make that automation trustworthy enough for a client-facing
channel, where a bad send (or a silent bounce) costs more than a missed internal task ever would.

## 📝 Proposed Solution

One `OutboundMessage` aggregate, three producers, one consumer-side mechanism:

1. **Producers** (how a draft is created — differs per `kind`):
   - `client_questions_batch` (US-6.1): a Member selects approved `client_question` items and
     batches them — the only kind created by direct user action, not an event.
   - `meeting_summary` (US-6.3): auto-drafted by this spec's own reaction to
     `ExtractionRunCompleted` (App Spec event, already defined) — reuses the same `LlmAdapter`
     *adapter* as Extraction & Approval Queue, but **defines its own request/response contract**
     (Data Model/API Contracts below), per that spec's own note that F7 "must define its own
     `kind`-shaped response, not retrofit this one."
   - `progress_report` (US-6.4): manually triggered by a Member from the Project page — no
     triggering event exists in MVP (confirmed in App Spec §1.4), by design.
2. **One approval gate, every kind, no exceptions (X4):** every `OutboundMessage` starts
   `pending_approval`; a Member reviews/edits the drafted `subject`/`body_md`, then either rejects
   it or approves it, choosing (or confirming the default) `channel`. **No `OutboundMessage` is
   ever auto-approved, regardless of Auto Mode or channel** — this is an absolute App Spec
   invariant (X4) this feature must never add a bypass to, and nothing in this design does.
3. **One delivery mechanism, two channels:**
   - `gmail_draft` (default): `EmailAdapter.createDraft` wraps Gmail's `drafts.create` — the
     Member's own mailbox is the delivery proof, so `delivery_status = n_a` forever on this path.
   - `direct_send` (opt-in): `EmailAdapter.sendMessage` wraps Gmail's `messages.send` — Cadenza
     itself is now responsible for knowing whether it actually landed, which is where the grounded
     bounce-detection design below comes in. **Scope correction (review finding):** the App Spec's
     Q14 frames this as "opt-in per message or per Project," but this spec builds only the
     per-message choice on `ApproveAndDeliver` — there is no persisted per-Project `direct_send`
     default anywhere in this spec's Data Model. A per-Project default is a thin UI convenience
     (pre-select the channel) with no new mechanism underneath; deferred as a cheap v2 addition,
     not built now, rather than left as an accidental gap between prose and contract.
4. **Answer tracking** (US-6.2) is intentionally dumb by design (Q12ii): a Member reads the
   client's reply (by e-mail or any out-of-band channel) and manually flips `answer_status`. No
   reply-parsing, no auto-threading to disambiguate which of several bundled questions a free-text
   reply addresses — confirmed out of MVP scope in the brief, not an oversight.

## 📝 Architecture

```
                    ┌─ US-6.1: Member selects approved client_questions, batches
ExtractionRunCompleted ─┤
                    └─ US-6.3: auto-draft meeting_summary via LlmAdapter.draftSummary
Member (Project page) ──── US-6.4: manual trigger → LlmAdapter.draftProgressReport
                                          │
                                          ▼
                              OutboundMessage (pending_approval)
                                          │
                         Member reviews/edits/approves, picks channel
                                          │
                        ┌─────────────────┴─────────────────┐
                        ▼                                    ▼
              channel = gmail_draft                 channel = direct_send
              EmailAdapter.createDraft()            EmailAdapter.sendMessage()
                        │                                    │
              success → approved_drafted            success → approved_sent, delivery_status=sent
              failure → approved_delivery_failed     failure → approved_delivery_failed (sync API error)
                        │                                    │
                     delivery_status = n_a          [async] bounce-detection pipeline (below)
                                                             │
                                                 delivery_status: sent → bounced (DSN matched,
                                                   no fixed time cutoff) or: stays sent (no DSN yet)

Separately: Member reads a reply (any channel) → ClientQuestion.answer_status flips manually
→ ClientQuestionAnswered fires → K4 recomputed live. ClientQuestionReopened is the inverse
(US-6.2's own correction path), already defined in the App Spec (Phase 2 challenger finding).
```

**Send idempotency (review finding, Critical — closed before the bounce-detection design below,
since it depends on the same persisted id):** `ApproveAndDeliver`/`RetryDelivery`'s `direct_send`
path had no guard against a double-send if a prior attempt's outcome was ambiguous (client-side
timeout, a crash between Gmail accepting the send and the local write committing) — clicking
"retry" in that state would call `messages.send` a second time with identical content, and Gmail
has nothing to deduplicate against, so the client receives two copies of the same e-mail. Fixed the
same way Agent-Ready Issue Creation's `createIssue` closed the identical class of bug (its own
Risks note: "a lost success response... a null-check before retry does nothing there"):
`EmailAdapter.sendMessage` always embeds a stable custom header, `X-Cadenza-Outbound-Id:
{outbound_message_id}`, in the outgoing MIME message. Before *every* `direct_send` attempt — the
first one included, not just retries — `EmailAdapter` first calls
`findSentMessageByMarker(outbound_message_id)` (a `users.messages.list` search scoped to `SENT`
for that header value); a match means a prior attempt already succeeded server-side regardless of
what the local record shows, so the found message's Gmail id is adopted and no second
`messages.send` call is ever made. Only when no match is found does the actual send happen. The
same marker-plus-search guard also gives this spec a real place to persist Gmail's own message id
(see Data Model's new `channel_message_id` field) — needed by the bounce-correlation design below,
which otherwise had nothing but a recipient address and a timestamp to match against.

**Grounded bounce-detection design (resolves Q-NB10 and Q-NB13 #4 — this session had live web
access, unlike F2/F4/F6's own Risks notes where it was denied):**

Gmail's API has **no per-message send/bounce webhook** — confirmed directly against Google's own
docs, not assumed. The only event-driven primitive is mailbox-level: `users.watch` registers a
Cloud Pub/Sub topic that receives a notification on *any* change to the mailbox (filtered to a
label, e.g. `INBOX`), carrying a new `historyId` — not the message itself. The actual delta is
fetched with a follow-up `users.history.list` call. Gmail bounces back a Delivery Status
Notification from `mailer-daemon@*` into the same inbox the send happened from, carrying an
`X-Failed-Recipients` header and an embedded SMTP status code — there is no dedicated bounce API,
this is just a normal inbound message to parse. (**Sources, confirmed by direct search this
session:** Google's Gmail API push-notifications guide and `users.watch` reference at
`developers.google.com/gmail/api/guides/push` and `/gmail/api/v1/reference/users/watch`; bounce
format per Google Apps Script community examples matching Gmail's own "Mail Delivery Subsystem"
format, cross-referenced against `support.google.com/mail/answer/6596`.)

So the design is: **`users.watch` + Pub/Sub + `history.list`, not raw polling** — event-driven
within Gmail's own constraints, not "check the inbox every N minutes":

1. **Registration is a precondition of the first send, not a fire-and-forget side effect (review
   finding — the original draft left the ordering between the two unstated).** The very first
   time `ApproveAndDeliver` is about to actually call `sendMessage` for a Workspace with no
   `gmail_bounce_watch_history_id` yet, it registers `users.watch` on the owner's Gmail mailbox
   (`INBOX` label, pointed at a Cadenza-owned Pub/Sub topic) **synchronously, before the send call**
   — the baseline `historyId` this returns is persisted first, so no message can ever be sent
   without a watch (and a history baseline) already in place to catch its bounce. A Workspace that
   never uses `direct_send` never pays this cost (still lazy, just correctly ordered).
2. **`watch` expires within 7 days and must be renewed** (confirmed: Google's own guide says
   "re-call watch at least every 7 days... recommends calling watch once per day," and a missed
   renewal fails *silently* — notifications just stop, no error). A daily scheduled job re-calls
   `watch` — same scheduled-job mechanism Transcript & Recording Retention Sweep already
   established, not a new pattern. **`gmail_bounce_watch_expires_at` is itself the owner-visible
   health signal for this job** (see UI/UX and Risks — a review finding: the original draft
   claimed the existing Integrations OAuth-status display already covered this, which it doesn't,
   since OAuth being valid and the renewal job actually running are independent failure modes): a
   value in the past means the job has stopped renewing, no new field needed to say so.
3. A Pub/Sub push notification (new `historyId`) triggers `HandleGmailWatchNotification`, which
   calls `users.history.list` since the last processed `historyId` (stored on `Workspace`, see
   Data Model), filtered to new `INBOX` messages.
4. Among the new messages, any from `mailer-daemon@*` is parsed for the `X-Failed-Recipients`
   header and SMTP status. **Correlation (redesigned at review — see below for why the original
   time-boxed version was wrong):** the failed recipient address is matched against every
   `OutboundMessage` with `channel = direct_send`, `delivery_status = sent`, whose
   `recipient_contact_ids` includes that address **and whose `sent_at` is no later than the DSN's
   own `Date` header** (a bounce cannot correlate to a message sent after the bounce was
   generated). If more than one candidate qualifies (two sends to the same recipient on different
   messages), the one with the **latest qualifying `sent_at`** wins — the most recent plausible
   cause of a given bounce. A DSN matching zero candidates (the owner's own unrelated personal
   mail bouncing in the same inbox) is discarded, not misattributed.
5. A correlated DSN sets `delivery_status = bounced`, using the matched message's
   `channel_message_id` (see Data Model) as the audit trail of what was actually matched against.
   **Review correction — no fixed time window discards a legitimate late bounce:** the original
   draft closed matching eligibility 24 h after `sent_at` and treated anything later as "silence,"
   reusing the same honest-signal framing the App Spec applies to consent (Q15) and unanswered
   questions (WF6 edge case 1). That framing doesn't actually transfer: consent-silence and an
   unanswered question are genuinely signal-free forever, but a DSN delayed past 24 h by a
   recipient's own retry/queueing behavior is a real signal arriving late, and WF6 edge case 2
   (App Spec) says a bounced message must never keep looking delivered — discarding a late-but-real
   DSN would do exactly that. A `sent` message therefore **stays eligible for correlation
   indefinitely** (bounded only by the Workspace's own data-retention policy, not a fixed window);
   there is no "stays `sent` because the window closed" case anymore, only "stays `sent` because no
   DSN has arrived yet" (which remains honestly open-ended, not falsely time-boxed).
6. **If the watch/renewal mechanism itself breaks** (the daily job fails repeatedly, a Pub/Sub
   permission/quota issue, a revoked OAuth grant) — direct-sent messages simply never get a bounce
   signal and stay at `delivery_status = sent` indefinitely, **which is the exact "looks delivered
   when it might not be" state WF6 edge case 2 warns against — named honestly as a real exposure
   here, not downplayed as merely "not incorrect"** (review correction: the original draft
   claimed `sent` was never an incorrect status in this case, which doesn't hold if the message
   genuinely bounced and the broken pipeline just never found out). Accepted as an MVP limitation
   because `gmail_draft` (the default channel) carries none of this risk at all, and because the
   `gmail_bounce_watch_expires_at` is now owner-visible (step 2) rather than silently
   invisible — see Risks for the full, honest statement.

## 📝 Data Model

**OutboundMessage** (extends App Spec §1.4 — two schema amendments, below)
| Field | This spec's usage |
|---|---|
| status | **App Spec amended:** adds `approved_delivery_failed` — set when the channel-specific delivery *action itself* errors synchronously (`drafts.create` or `messages.send` call fails — OAuth expired, quota, network), for **either** channel, distinct from `approved_drafted`/`approved_sent` which both imply the action succeeded. Gap this closes: the original enum (`pending_approval, approved_drafted, approved_sent, rejected`) had no value for "approved, delivery attempted, but the attempt itself failed" — `approved_sent` literally means sent, so it can't double as a failure state, and Q-NB10's own recommendation ("`delivery_status = failed` covers it") doesn't work either, since `delivery_status` is only meaningful once a message actually reached a channel's terminal status. One new enum value, not a repurposed field. |
| delivery_status | `n_a` (gmail_draft, always); for `direct_send`: `sent` immediately on a successful `messages.send` call, `bounced` once the bounce-detection pipeline correlates a DSN, `failed` is **not used by this spec** (superseded by `status = approved_delivery_failed` above — kept in the enum for backward schema compatibility, but this spec never writes it) |
| channel_message_id | **App Spec amended (new field, added at review):** Gmail's own assigned message id for a successfully sent/drafted e-mail, captured from the `messages.send`/`drafts.create` response. **Gap this closes:** without it, the bounce-detection pipeline had nothing but a recipient address and a timestamp to correlate a DSN against, and the send-idempotency guard (Architecture) had no way to recognize "this `OutboundMessage` was already delivered" independent of Cadenza's own local state. `null` until a successful send/draft; never cleared afterward |

**Workspace** (extends App Spec §1.4 — two new fields, this feature's own operational state for
the bounce-detection pipeline)
| Field | Type | Multi | Required | Notes |
|---|---|---|---|---|
| gmail_bounce_watch_history_id | text | no | no | last processed Gmail `historyId`; `null` until the Workspace's first `direct_send` ever registers a `watch` call (lazy, see Architecture step 1) |
| gmail_bounce_watch_expires_at | datetime | no | no | Gmail's own watch expiration (≤ 7 days out); the daily renewal job re-registers before this lapses |

### Domain invariants

- No `OutboundMessage` is ever auto-approved, regardless of Auto Mode or channel (X4, App Spec —
  re-stated here as a boundary this feature's design never crosses, not re-derived).
- Every `recipient_contact_ids` entry has `provisional = false` at creation time (App Spec
  invariant) — `CreateOutboundMessage` rejects otherwise, never silently drops a recipient.
- `status = approved_delivery_failed` is only reachable from `pending_approval` (via a failed
  `drafts.create`/`messages.send` call at approval time) or from itself (a failed `RetryDelivery`)
  — never from `approved_drafted`/`approved_sent`, since those already imply the action succeeded
  and nothing in this spec un-sends a message.
- `delivery_status = bounced` is only reachable from `sent`, and only via a DSN the bounce-detection
  pipeline actually correlated to this specific message's `recipient_contact_ids` and
  `channel_message_id` (never set speculatively or by a fixed timeout — see Architecture step 5's
  review correction on why there is no such timeout).
- A `direct_send` is never attempted twice for the same `OutboundMessage` without first checking
  for a prior success via its embedded `X-Cadenza-Outbound-Id` marker (Architecture's send-
  idempotency guard) — closes the double-send race a naive `RetryDelivery` would otherwise have.
- The same approved, un-rejected `client_question` is never included in more than one
  `OutboundMessage` at a time (review finding, Medium) — `CreateOutboundMessage` rejects a batch
  selection that includes a question already present in another `OutboundMessage` whose `status`
  isn't `rejected`.

## 📝 API Contracts

- `CreateOutboundMessage(kind, project_id, recipient_contact_ids, subject, body_md,
  source_item_ids) → OutboundMessage` — Member-only. Rejects if any recipient has
  `provisional = true` (clear message naming which contact, pointing at US-2.2's resolution path —
  same cross-story dependency the App Spec's own Cross-Story Impact Matrix names). **For
  `kind = client_questions_batch` (review finding, Medium):** also rejects if any
  `source_item_ids` entry (a `client_question`) is already present in another `OutboundMessage`
  whose `status ≠ rejected` — without this, two open tabs or a double-click could batch the same
  question twice, and the client would receive it in two unrelated threads, undermining the exact
  client-trust goal (K3/K4) this feature exists to serve.
- `ApproveAndDeliver(outbound_message_id, channel, edited_subject?, edited_body_md?) → OutboundMessage`
  — Member-only, the one approval action for every `kind`. Applies any edits, then:
  - `channel = gmail_draft` → `EmailAdapter.createDraft`; success → `approved_drafted`,
    `delivery_status = n_a`, `channel_message_id` set to the returned draft id; failure →
    `approved_delivery_failed`.
  - `channel = direct_send` → first ensures the Workspace's bounce watch is registered
    (Architecture step 1 — synchronous precondition, not fire-and-forget), then
    `EmailAdapter.sendMessage` (which itself checks the `X-Cadenza-Outbound-Id` marker before
    sending — Architecture's idempotency guard); success → `approved_sent`, `delivery_status =
    sent`, `sent_at` set, `channel_message_id` set, `OutboundMessageSent` fires; failure (the API
    call itself errors, and no prior-success marker was found) → `approved_delivery_failed`,
    nothing fires.
- `RetryDelivery(outbound_message_id) → OutboundMessage` — Member-only; legal only from
  `status = approved_delivery_failed`. Re-attempts the same channel's action with the same
  content and the same idempotency guard as the original `ApproveAndDeliver` call — **not** a
  separate, unguarded second call (review finding, Critical: this is precisely where the
  double-send race lived before the marker-and-search guard was added). Exists because the two
  most likely causes (expired OAuth, a transient quota blip) are usually fixed by the time the
  owner notices and retries, not by editing the message itself.
- `RejectOutboundMessage(outbound_message_id) → OutboundMessage` — Member-only, from
  `pending_approval` only.
- `MarkAnswered(client_question_id) → ClientQuestion` / `ReopenAnswered(client_question_id) →
  ClientQuestion` (US-6.2) — Member-only. The first sets `answer_status = answered`,
  `answered_at = now`, fires `ClientQuestionAnswered`. The second reverts both and fires
  `ClientQuestionReopened` (App Spec event, already defined at the Phase 2 challenger gate) — the
  only way K4 (computed live, never an append-only counter) stays correct after a correction.
- `TriggerProgressReport(project_id) → OutboundMessage` (US-6.4) — Member-only. Runs the
  aggregation query (recently-completed Issues + answered Questions for the Project since the
  last `progress_report` sent, or since Project creation if none exists) through
  `LlmAdapter.draftProgressReport`, creating a `pending_approval` message. **No dedup guard** — a
  second trigger before the first is sent creates a second draft (WF6 edge case per the brief); the
  owner discards the stale one via `RejectOutboundMessage`, same mechanism as any other rejection.
- Internal, not owner-facing:
  - **`LlmAdapter.draftSummary(meeting_id, extracted_items) → { subject, body_md }` — the concrete
    contract (review finding, Medium: the first draft left this as an untyped one-liner, well
    short of the rigor Extraction & Approval Queue's own `LlmAdapter.extract` contract set):**
    ```
    Request:  { meeting_id: string,
                 extracted_items: [{ kind, summary_text, evidence_segment_ids }] }
                 // full ExtractedItem rows (not bare ids) — the prompt needs summary_text and
                 // Evidence text to draft readable prose, same data-exposure level F2's own
                 // extract call already works with internally
    Response: { subject: string, body_md: string }
    ```
    Triggered by `ExtractionRunCompleted`. **Failure (API error or an unparseable response):** no
    draft is created for that meeting at all (no partial/garbled `OutboundMessage` is ever
    persisted) — the owner falls back to drafting one manually from the Meeting record, same
    fallback named in US-6.3's own failure path.
  - **`LlmAdapter.draftProgressReport(project_id, completed_issues, answered_questions) →
    { subject, body_md }` — same contract rigor:**
    ```
    Request:  { project_id: string,
                 completed_issues: [{ tracker_issue_id, title }],
                 answered_questions: [{ summary_text, answered_at }] }
    Response: { subject: string, body_md: string }
    ```
    Triggered by `TriggerProgressReport`. If the aggregation query finds nothing new since the
    last report, the draft says so explicitly (the brief's own stated alternate path) rather than
    the LLM call fabricating content from an empty input — enforced by never calling `LlmAdapter`
    at all when the aggregation is empty, a template-only "nothing new to report" draft instead.
  - `EmailAdapter.createDraft(subject, body_md, recipients, outbound_message_id) →
    { gmail_draft_id }`, `EmailAdapter.sendMessage(subject, body_md, recipients,
    outbound_message_id) → { gmail_message_id }` — both embed `X-Cadenza-Outbound-Id:
    {outbound_message_id}` in the MIME message; `sendMessage` first calls
    `findSentMessageByMarker(outbound_message_id)` and short-circuits to that result if found
    (Architecture's idempotency guard). `EmailAdapter.registerBounceWatch(workspace_id) →
    { history_id, expires_at }`, `EmailAdapter.listHistorySince(history_id) → { new_history_id,
    messages }` — all internal, C8.
  - `HandleGmailWatchNotification(workspace_id, pubsub_payload) → void` — webhook receiver for
    Pub/Sub pushes; calls `listHistorySince`, filters for DSNs, correlates by recipient +
    `sent_at ≤ DSN date` + latest-wins tie-break (Architecture steps 3–5), updates
    `delivery_status`.
  - `RenewGmailBounceWatch() → void` — the daily scheduled job (Architecture step 2); re-registers
    `watch` for every Workspace with a non-null `gmail_bounce_watch_history_id` whose
    `gmail_bounce_watch_expires_at` is within 24 h, advancing `gmail_bounce_watch_expires_at` on
    success. No new field needed to expose the job's health: `gmail_bounce_watch_expires_at`
    itself is the owner-visible signal — if it's ever in the past, the renewal job has stopped
    running (see UI/UX).

## 📝 UI/UX

- **Client Comms** (`/client-comms`, already named in the App Spec's own Custom Pages table): one
  list per status — `pending_approval` (review/edit/approve/reject), `approved_drafted`/
  `approved_sent` (sent history, delivery status shown as text, never a raw enum value),
  `approved_delivery_failed` (with the "retry delivery" action inline, not merely failing after
  the click a second time with no recovery path). A `client_questions_batch` draft shows each
  bundled question with its own "mark answered"/"reopen" toggle inline, not a separate page — this
  is where US-6.2 actually lives day to day.
- **Project page** (existing, `/projects/:id`): a "Send Progress Report" trigger button (US-6.4),
  disabled with a tooltip if a `progress_report` is already `pending_approval` for this Project
  (a soft nudge against the no-dedup edge case, not a hard block — the brief's own alternate path
  still allows triggering twice, this just makes the existing-draft state visible first).
- **Settings → Integrations** (existing page): Gmail connection status already shown here.
  **Addition (review finding, Critical — the original draft claimed this page already covered
  bounce-pipeline health, which it doesn't):** a one-line "bounce detection: active" /
  "bounce detection: not confirmed active since <date>" indicator, computed directly from
  `Workspace.gmail_bounce_watch_expires_at` (in the past or null while `direct_send` has been
  used → not confirmed active) — no new field, no new job, just surfacing a value this spec
  already persists. This is the one piece of owner-facing UI the bounce pipeline needs; everything
  else about it (Pub/Sub, `history.list`, DSN parsing) stays invisible infrastructure, same as
  Linear's webhook plumbing in PR Loop to Gated Merge has no owner-facing surface either.

## 📝 Edge Cases & Failure Scenarios

1. **A recipient is still a Provisional Contact.** `CreateOutboundMessage` rejects at creation,
   pointing at US-2.2's resolution path (WF6 edge case 5 / brief's own failure path for US-6.1).
2. **`direct_send` is enabled but the message bounces.** Never silently looks "delivered" —
   `delivery_status` only reaches `sent` on Gmail's own acceptance, and the bounce-detection
   pipeline (Architecture) can still flip it to `bounced` afterward.
3. **The `messages.send`/`drafts.create` API call itself fails** (expired OAuth, quota, outage) —
   `status = approved_delivery_failed`, distinct from a bounce (which implies Gmail *did* accept
   it) — resolves Q-NB10 with a real mechanism, not a repurposed field (see Data Model).
4. **Two meetings with the same Client on the same day produce two `meeting_summary` drafts.**
   Both surface distinctly in Client Comms; no auto-merge (WF6 edge case 4) — the owner combines
   them manually via `RejectOutboundMessage` on one plus an edit on the other, or sends both.
5. **The source `ExtractionRun` for a meeting failed.** No `meeting_summary` draft is ever created
   (US-6.3's failure path) — same fallback as any missing-summary case, no silent gap.
6. **A Member marks the wrong question answered in a multi-question batch.** `ReopenAnswered`
   reverses it fully — `answer_status`, `answered_at`, and K4's live computation all correct
   immediately (US-6.2's own failure path, the Phase 2 challenger's CRITICAL fix already built into
   the App Spec's domain events — this spec just wires the UI action to it).
7. **A client's reply never reaches a tracked inbox** (wrong thread, internal forward). Stays
   `unanswered` past 48 h — a correct, honest signal (WF6 edge case 1), and the Member can still
   mark it answered from any out-of-band channel (a call, Slack) via the same manual action.
8. **`progress_report` is triggered twice before the first is sent.** Both drafts coexist, no
   dedup — the owner discards the stale one via `RejectOutboundMessage` (US-6.4's failure path;
   the Project-page UI's disabled-trigger nudge, above, reduces how often this actually happens
   without forbidding it).
9. **A DSN arrives for an address that was never a `direct_send` recipient of any currently-`sent`
   message** (the owner's own unrelated personal e-mail bounced in the same inbox). Discarded, not
   misattributed to any `OutboundMessage` — the correlation step (Architecture step 4) only acts on
   a `recipient_contact_ids` + `sent_at ≤ DSN date` match; zero matches is simply ignored.
10. **The Gmail watch/renewal mechanism itself silently stops working** (revoked OAuth grant, a
    broken renewal job). Direct-sent messages stay at `delivery_status = sent` indefinitely — a
    real, named exposure (see Architecture step 6 and Risks for why this is *not* downplayed as a
    merely-correct status), mitigated by `gmail_bounce_watch_expires_at` being owner-visible on the
    Integrations page rather than silently invisible.
11. **A `direct_send` attempt's outcome is ambiguous** (client-side timeout, or a crash between
    Gmail accepting the send and the local write committing) **and the owner clicks "retry
    delivery."** The send-idempotency guard (Architecture, `X-Cadenza-Outbound-Id` marker +
    `findSentMessageByMarker` search) detects the prior success and adopts it rather than sending a
    second copy — closes what would otherwise be a real double-send-to-the-client risk (review
    finding, Critical).
12. **The same approved `client_question` is selected into two batches** (a double-click, two open
    tabs). `CreateOutboundMessage` rejects the second batch's creation outright, naming which
    question is already pending elsewhere — never two sends of the same question to the client
    (review finding, Medium).

## 📝 Risks & Impact Review

- **Hard-to-reverse:** none within Cadenza's own data — `RetryDelivery`/`RejectOutboundMessage`
  cover every failure path. The one real hard-to-reverse action is a `direct_send` itself (an
  e-mail, once accepted by Gmail, cannot be unsent) — which is exactly why the approval gate (X4)
  exists, and why this spec never weakens it.
- **Q-NB10 — resolved, not carried forward.** A new `OutboundMessage.status` value
  (`approved_delivery_failed`) distinguishes "the delivery action itself failed" from both
  `approved_sent` (it worked) and `bounced` (it worked, then the recipient's server rejected it
  later) — see Data Model for why repurposing `delivery_status` (the brief's own original
  recommendation) doesn't actually work once examined against the full state machine.
- **Q-NB13 #4 — resolved, grounded against Gmail's actual API docs this session** (unlike F2/F4/F6,
  where equivalent vendor-capability questions couldn't be checked live). No native bounce
  webhook exists; `users.watch` + Pub/Sub + `history.list`, filtering inbound DSNs, correlated by
  recipient + `sent_at`-ordering against the now-persisted `channel_message_id` (review finding,
  High — the original draft named this correlation but never gave it anything but a recipient
  address and timestamp to work with) is the real mechanism — not a vague "watch the mailbox."
  **What's still an implementation detail, not a design gap:** the exact DSN body format to parse
  the `X-Failed-Recipients` header from needs confirming against a real DSN at build time — same
  caveat class as Agent-Ready Issue Creation's Linear idempotency-key format.
- **Known, accepted MVP limitation, stated honestly (review correction — the original draft both
  overclaimed owner-visibility and downplayed the actual exposure):** if the watch-renewal job
  itself breaks, direct-sent messages stop getting bounce signals and stay at `delivery_status =
  sent` — if one of those messages genuinely bounced, this **is** the exact "looks delivered when
  it isn't" state WF6 edge case 2 says must never happen, not a merely-stale-but-still-correct
  status. The owner's one signal is `gmail_bounce_watch_expires_at` on the Integrations page (UI/UX
  — a real addition this spec makes, not the pre-existing OAuth-status display the first draft
  incorrectly pointed to, since OAuth validity and the renewal job actually running are independent
  failure modes). Accepted as MVP scope because `gmail_draft` (the default channel) carries none
  of this risk at all, and because active monitoring/alerting on the renewal job itself is an
  infra-ops concern this scale doesn't yet justify building — not because the exposure is small.
- **Scope-cohesion judgment, surfaced rather than silently decided (review finding):** the
  reviewer flagged that the Gmail bounce-detection pipeline (Architecture steps 1–6, the two new
  `Workspace` fields, the five new internal endpoints) has no dependency on *which* `OutboundMessage`
  `kind` triggered a `direct_send`, and that the base feature is explicitly designed to keep working
  with bounce detection absent (the MVP limitation above) — both true, and both consistent with the
  pipeline being a separable, later-arriving layer rather than inseparable from the drafting/
  approval core. Left bundled here rather than split into its own spec (same "do what you judge
  best" latitude already used for this session's other close calls): the pipeline has no
  independent story of its own in the brief, it only exists to make `direct_send`'s own
  `delivery_status` trustworthy, and `direct_send` itself is squarely inside US-6.1's stated scope
  — closer to F6's bundled settings-UI addition (one feature's own configuration, built inline)
  than to F1's Manual Upload/Retention Sweep split (genuinely independent entry points). Noted for
  the requester rather than silently decided either way.
- **Compatibility:** `OutboundMessage.status`'s new enum value, `OutboundMessage.channel_message_id`,
  and `Workspace`'s two new fields are all additive — no existing consumer (F5's seed data, any
  other spec) reads or writes any of them in a way this breaks. `delivery_status = failed` stays in
  the schema for backward compatibility but this spec never writes it (see Data Model) — not
  removed, since removing an enum value this session
  didn't verify has zero other readers would be a bigger, unjustified change.

## 📋 Phasing

Single phase — every story shares the approval/channel mechanism (TLDR's scope-cohesion note), but
built in dependency order within that one phase:

- **Phase 1 — Client Communications Loop** (US-6.1–6.4): the whole feature, core mechanism first.

## 📋 Implementation Plan

### Phase 1: Client Communications Loop

1. **`OutboundMessage` schema + approval/channel core + send idempotency.**
   `CreateOutboundMessage`, `ApproveAndDeliver`, `RejectOutboundMessage`, `RetryDelivery`;
   `EmailAdapter.createDraft`/`sendMessage` wiring, including the `X-Cadenza-Outbound-Id` marker
   and `findSentMessageByMarker` pre-send check; `channel_message_id` persisted on success. Test: a
   Provisional-Contact recipient is rejected at creation; approval with `gmail_draft` reaches
   `approved_drafted`/`delivery_status=n_a`/`channel_message_id` set; approval with `direct_send`
   reaches `approved_sent`/`delivery_status=sent`/`channel_message_id` set; a simulated API-call
   failure on either channel reaches `approved_delivery_failed`, and `RetryDelivery` recovers once
   the simulated failure clears; **a simulated ambiguous-outcome send (marker search finds a prior
   success) on `RetryDelivery` adopts that result and never calls `sendMessage` a second time**;
   `RejectOutboundMessage` is legal only from `pending_approval`.
2. **US-6.1: batch client questions.** The `/client-comms` batching UI; selecting multiple approved
   `client_question` items into one `client_questions_batch` draft; the already-batched dedup
   check. Test: a batch with a mixed set of resolved/unresolved-contact questions is rejected as a
   whole if any recipient is still provisional; an all-resolved batch creates a correct
   `pending_approval` draft; selecting a question already present in another non-rejected
   `OutboundMessage` is rejected, naming the conflicting message.
3. **US-6.2: mark answered / reopen.** `MarkAnswered`/`ReopenAnswered`, wired to the already-defined
   `ClientQuestionAnswered`/`ClientQuestionReopened` events. Test: marking answered sets
   `answer_status`/`answered_at` and K4's live query reflects it immediately; reopening clears both
   and K4 reflects that immediately too, with no residual "ever answered" trace left anywhere K4
   reads from.
4. **US-6.3: meeting summary auto-draft.** `LlmAdapter.draftSummary`, triggered by
   `ExtractionRunCompleted`. Test: a completed extraction run produces exactly one `pending_approval`
   `meeting_summary` draft; an `LlmAdapter` failure (API error or malformed response) produces zero
   drafts, not a partial one; two same-day meetings for the same Client produce two distinct drafts,
   never auto-merged.
5. **US-6.4: progress report on demand.** `TriggerProgressReport`, the aggregation query,
   `LlmAdapter.draftProgressReport`, the Project-page trigger UI (with its disabled-while-pending
   nudge). Test: triggering with completed Issues/answered Questions since the last report produces
   a populated draft; triggering with nothing new produces a template "nothing to report" draft, not
   an LLM call; triggering twice before the first sends leaves both coexisting, no crash, no dedup.
6. **Gmail bounce-detection pipeline.** `EmailAdapter.registerBounceWatch`/`listHistorySince`,
   `HandleGmailWatchNotification`, `RenewGmailBounceWatch` (the daily job), the two new `Workspace`
   fields, the Integrations-page health indicator. Test: the first `direct_send` for a Workspace
   registers a `watch` *before* the send call is made and persists
   `gmail_bounce_watch_history_id`/`expires_at`; the daily job re-registers a watch within 24 h of
   expiry and leaves one further from expiry untouched; a simulated DSN for a `sent` message's
   recipient with `sent_at ≤` the DSN's date flips it to `bounced`, using `channel_message_id` as
   the recorded match; two qualifying candidates resolve to the latest-`sent_at` one; a simulated
   DSN for an address that was never a `direct_send` recipient of any candidate is discarded, not
   misattributed; a message with no DSN yet stays `sent` with no fixed expiry on that state; a
   `gmail_bounce_watch_expires_at` in the past renders the Integrations page's indicator as "not
   confirmed active."
