# Manual Transcript Upload

Extends: `.ai/specs/2026-12-06-cadenza-meeting-capture-consent.md` (owns the `Meeting`/
`Transcript`/`Segment` schema this spec writes to)

## 📝 TLDR

When Cadenza's meeting bot can't capture a meeting at all — no Meet link, a platform it doesn't
support, a lobby the owner never admitted it from, a Vexa failure — the owner uploads a plain
text (optionally speaker-tagged) transcript instead, so the meeting isn't lost to the rest of the
product. Split out of Meeting Capture & Consent at review (`2026-12-06-cadenza-meeting-capture-
consent.md`): this capability has nothing to do with consent and functions independently of the
live bot integration — it needs only the `Meeting`/`Transcript`/`Segment` schema that spec owns.

## 📝 Problem Statement

Bot capture (Meeting Capture & Consent) fails in several named, expected ways: no join URL
exists, the platform doesn't support bots yet (Teams edge cases), the bot never got admitted
from a lobby, or Vexa itself is unreachable. Without a fallback, every one of those failure modes
means the meeting's content is simply gone — exactly the "lose it" outcome Cadenza exists to
prevent. The App Spec (WF1 edge case 2, §4 WF1) scopes this fallback as **text-only**: an earlier
estimate assumed raw-audio upload plus diarization (a second ASR vendor dependency); this was
right-sized at architect checkpoint #1, and independently confirmed moot by research showing Vexa
itself is live-join-only with no upload-transcription endpoint of its own — there was never a
vendor capability to lean on here either way.

## 📝 Proposed Solution

Accept a plain-text file, or a speaker-tagged variant (`Name: text` per line), and parse it
directly into the existing `Transcript`/`Segment` schema with `provider = manual_upload` /
`source = manual_upload`. No audio processing, no ASR, no diarization service. An untagged
upload's Segments simply have no `speaker_label` — this degrades gracefully into Extraction &
Approval Queue's existing Unowned Queue mechanism (a separate, already-specified feature) rather
than needing a new resolution path here.

If the target Meeting isn't yet assigned to a Project, the upload flow itself prompts for
assignment as part of the same action, reusing the same rejection rule Meeting Capture & Consent
already enforces (no Playbook → blocked) — this spec never creates an orphaned Transcript with no
Project, by construction, not by a second validation layer bolted on after the fact.

## 📝 Architecture

A single new service, `TranscriptUploadService`, sitting beside (not inside)
`TranscriptService` from the parent spec — it produces the same `Transcript`/`Segment` rows
through the same schema, distinguished only by `provider`/`source = manual_upload`. No adapter
is needed; there is no external vendor in this path.

## 📝 Data Model

No new entities. Uses `Meeting`, `Transcript`, `Segment` exactly as defined in Meeting Capture &
Consent's Data Model section — this spec is purely a second producer of `Transcript`/`Segment`
rows, not a schema owner.

**Sensitive data:** identical profile to the parent spec (`Segment.text` is verbatim meeting
content). No new PII surface is introduced by accepting a file upload instead of a bot capture.

## 📝 API Contracts

- `UploadTranscript(meeting_id, file) → Transcript` — accepts plain text or `Name: text`-tagged
  text only; rejects audio/video/binary input with a clear error naming the accepted format. If
  `meeting_id` resolves to a Meeting with `assignment_status = unassigned`, the same call flow
  prompts for Project assignment before accepting the file (reuses `AssignMeeting` from the
  parent spec; this call never completes with no Project set).

## 📝 UI/UX

- A file-picker action on a Meeting's detail view, available whenever `bot_status =
  not_captured`, or on-demand for any Meeting the owner wants to supplement manually.
- If assignment is still needed, the same screen asks for a Project before accepting the file —
  one combined step, not two separate screens the owner could abandon between.

No `Prototype:` reference — no design has been produced yet.

## 📝 Edge Cases & Failure Scenarios

1. **A malformed or empty file is uploaded.** Rejected with a clear error naming what's wrong;
   the Meeting stays `not_captured`; no partial `Transcript` is created.
2. **An untagged (no `Name:` prefixes) file is uploaded.** Parsed successfully; every `Segment`
   has `speaker_label = null`; `Transcript.quality_flag = low_confidence` (same flag Meeting
   Capture & Consent uses for a mid-call Vexa drop — reused, not a new mechanism) so downstream
   extraction treats it with the same caution as any other incomplete-looking transcript.
3. **A partially-tagged file** (some lines `Name: text`, some bare). Each line is parsed on its
   own merit — tagged lines get a `speaker_label`, untagged ones don't. No all-or-nothing
   rejection; a partially useful file is still useful.
4. **The Meeting is already `assigned` and has an existing `Transcript`** (e.g. a prior bot
   capture failed partway and produced a `failed`-status Transcript). The upload replaces it —
   since `meeting_id` is unique on `Transcript`, this must be an explicit "replace" write, not an
   attempted second insert that violates the uniqueness constraint; the owner should see which
   outcome occurred (new vs. replaced), not a silent overwrite.
5. **The owner abandons the upload flow after being prompted for Project assignment but before
   actually uploading a file.** No `Transcript` is created, and no `Meeting.project_id` write
   happens either, if assignment and upload are meant to be atomic — **decide this is one
   transaction** (assignment only commits if the file is also accepted) rather than leaving a
   newly-assigned Meeting with still no Transcript and no indication why.

## 📝 Risks & Impact Review

- **Reversibility:** uploading a Transcript is itself reversible in the ordinary sense (it can be
  replaced, per Edge Case 4) — this spec introduces no new irreversible action, unlike the
  parent spec's discard cascade.
- **Compatibility:** no existing contract to break (greenfield). This spec's only coupling is to
  the parent spec's `Transcript`/`Segment` schema — if that schema changes, this spec's parser
  output must change with it; no independent schema to maintain in parallel.
- **Sensitive data:** no new risk beyond what the parent spec already states for `Segment.text`.

## 📋 Phasing

Single phase — this capability is small enough (and already independently-scoped) not to need
internal phasing of its own.

## 📋 Implementation Plan

1. **Upload endpoint + plain-text/tagged-text parser.** Accept a file, detect tagged vs. untagged
   format, write `Transcript` (`provider = manual_upload`) and `Segment` (`source =
   manual_upload`) rows. Test: a valid plain-text file and a valid tagged-text file each produce
   the correct `Segment.speaker_label` pattern (all null vs. populated per line).
2. **Reject invalid input.** Non-text (binary/audio/video) or empty files are rejected with a
   clear, specific error; no partial `Transcript` row survives a rejection. Test: an empty file
   and a binary file are each rejected, and no `Transcript` row exists afterward for that attempt.
3. **Assignment-gated upload for an unassigned Meeting.** If `assignment_status ≠ assigned`,
   require a Project selection as part of the same submission; the whole action is one
   transaction (both the assignment and the Transcript creation commit together, or neither
   does). Test: submitting without a valid Project leaves both `Meeting.project_id` unset and no
   `Transcript` created; submitting with one commits both.
4. **Replace an existing `Transcript` for the same Meeting.** A second upload (or an upload after
   a failed bot capture) replaces rather than duplicate-inserts. Test: uploading twice for the
   same Meeting results in exactly one `Transcript` row, reflecting the second upload's content.
5. **Degrade partially-tagged input gracefully.** Mixed tagged/untagged lines are each parsed on
   their own terms, and the resulting Transcript is flagged `low_confidence` if any line lacks a
   `speaker_label`. Test: a file with 50% tagged lines produces Segments matching that exact
   pattern and the low-confidence flag.
