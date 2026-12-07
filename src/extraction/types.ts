// Domain types for Extraction & Approval Queue, Phase 1a (extraction only).
// See .ai/specs/2026-12-06-cadenza-extraction-approval-queue.md (Data Model).

export type ExtractedItemKind = "decision" | "action_item" | "client_question" | "risk";
export type ExtractionRunStatus = "running" | "completed" | "failed";
export type ExtractedItemStatus =
  | "pending_approval"
  | "approved"
  | "edited_approved"
  | "rejected"
  | "merged_into_existing";
export type ApprovalMode = "manual" | "auto";
export type OwnerResolutionStatus = "resolved" | "unowned";
export type AnswerStatus = "unanswered" | "answered";
export type RiskSeverity = "low" | "medium" | "high";
export type SignatureConfidence = "email_matched" | "name_only";
export type ResolvesToType = "member" | "client_contact" | "provisional_contact";

export interface ExtractionRun {
  id: string;
  meetingId: string;
  llmProvider: string;
  llmModel: string;
  status: ExtractionRunStatus;
  startedAt: Date;
  completedAt: Date | null;
}

export interface ExtractedItem {
  id: string;
  extractionRunId: string;
  projectId: string;
  kind: ExtractedItemKind;
  summaryText: string;
  llmOriginalSummaryText: string;
  confidence: number | null;
  status: ExtractedItemStatus;
  mergedIntoItemId: string | null;
  approvalMode: ApprovalMode;
  approvedBy: string | null;
  approvedAt: Date | null;
}

export interface ActionItemExtension {
  extractedItemId: string;
  ownerMemberId: string | null;
  ownerResolutionStatus: OwnerResolutionStatus;
  isClientFacing: boolean;
  resultingIssueId: string | null;
}

export interface ClientQuestionExtension {
  extractedItemId: string;
  clientContactId: string | null;
  answerStatus: AnswerStatus;
  answeredAt: Date | null;
  slaHours: number;
}

export interface RiskExtension {
  extractedItemId: string;
  severity: RiskSeverity;
}

export interface SpeakerMapping {
  id: string;
  workspaceId: string;
  speakerSignature: string;
  signatureConfidence: SignatureConfidence;
  resolvesToType: ResolvesToType;
  resolvesToId: string;
  confirmedBy: string | null;
  confirmedAt: Date | null;
}

export interface Client {
  id: string;
  workspaceId: string;
  name: string;
}

export interface ClientContact {
  id: string;
  clientId: string;
  name: string;
  email: string | null;
  provisional: boolean;
}

interface ExtractionRunRow {
  id: string;
  meeting_id: string;
  llm_provider: string;
  llm_model: string;
  status: ExtractionRunStatus;
  started_at: Date;
  completed_at: Date | null;
}

export function mapExtractionRunRow(row: ExtractionRunRow): ExtractionRun {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    llmProvider: row.llm_provider,
    llmModel: row.llm_model,
    status: row.status,
    startedAt: new Date(row.started_at),
    completedAt: row.completed_at ? new Date(row.completed_at) : null,
  };
}

interface ExtractedItemRow {
  id: string;
  extraction_run_id: string;
  project_id: string;
  kind: ExtractedItemKind;
  summary_text: string;
  llm_original_summary_text: string;
  confidence: number | null;
  status: ExtractedItemStatus;
  merged_into_item_id: string | null;
  approval_mode: ApprovalMode;
  approved_by: string | null;
  approved_at: Date | null;
}

export function mapExtractedItemRow(row: ExtractedItemRow): ExtractedItem {
  return {
    id: row.id,
    extractionRunId: row.extraction_run_id,
    projectId: row.project_id,
    kind: row.kind,
    summaryText: row.summary_text,
    llmOriginalSummaryText: row.llm_original_summary_text,
    confidence: row.confidence,
    status: row.status,
    mergedIntoItemId: row.merged_into_item_id,
    approvalMode: row.approval_mode,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at ? new Date(row.approved_at) : null,
  };
}

interface SpeakerMappingRow {
  id: string;
  workspace_id: string;
  speaker_signature: string;
  signature_confidence: SignatureConfidence;
  resolves_to_type: ResolvesToType;
  resolves_to_id: string;
  confirmed_by: string | null;
  confirmed_at: Date | null;
}

export function mapSpeakerMappingRow(row: SpeakerMappingRow): SpeakerMapping {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    speakerSignature: row.speaker_signature,
    signatureConfidence: row.signature_confidence,
    resolvesToType: row.resolves_to_type,
    resolvesToId: row.resolves_to_id,
    confirmedBy: row.confirmed_by,
    confirmedAt: row.confirmed_at ? new Date(row.confirmed_at) : null,
  };
}

interface ClientContactRow {
  id: string;
  client_id: string;
  name: string;
  email: string | null;
  provisional: boolean;
}

export function mapClientContactRow(row: ClientContactRow): ClientContact {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    email: row.email,
    provisional: row.provisional,
  };
}
