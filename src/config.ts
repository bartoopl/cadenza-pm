function requireEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/** For vendor credentials that are legitimately unset until an operator configures that integration. */
function optionalEnv(name: string): string | undefined {
  return process.env[name] || undefined;
}

/**
 * Scope reduction (see .ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md):
 * the spec assumes a per-Workspace `retention_days_transcripts` column, but
 * there is no Workspace table yet (single-tenant MVP — same precedent as
 * `calendar_connection`'s singleton row in the meeting-capture-consent
 * migration). Modeled as one global config value until a real Workspace
 * table lands. Unset, zero, negative, or non-numeric all fail safe to "do
 * not run the sweep" (spec Edge Case 4) rather than defaulting to immediate
 * deletion.
 */
function optionalPositiveInt(name: string): number | undefined {
  const raw = optionalEnv(name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export const config = {
  port: Number(process.env["PORT"] ?? 3000),
  databaseUrl: requireEnv(
    "DATABASE_URL",
    "postgres://cadenza:cadenza@localhost:5432/cadenza",
  ),
  vexa: {
    apiUrl: optionalEnv("VEXA_API_URL"),
    apiKey: optionalEnv("VEXA_API_KEY"),
  },
  googleOAuth: {
    clientId: optionalEnv("GOOGLE_OAUTH_CLIENT_ID"),
    clientSecret: optionalEnv("GOOGLE_OAUTH_CLIENT_SECRET"),
  },
  retentionDaysTranscripts: optionalPositiveInt("RETENTION_DAYS_TRANSCRIPTS"),
  llm: {
    provider: optionalEnv("LLM_PROVIDER"),
    anthropicApiKey: optionalEnv("ANTHROPIC_API_KEY"),
  },
};
