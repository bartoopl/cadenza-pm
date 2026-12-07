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
};
