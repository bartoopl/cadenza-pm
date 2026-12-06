function requireEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  port: Number(process.env["PORT"] ?? 3000),
  databaseUrl: requireEnv(
    "DATABASE_URL",
    "postgres://cadenza:cadenza@localhost:5432/cadenza",
  ),
};
