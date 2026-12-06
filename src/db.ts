import { Pool } from "pg";
import { config } from "./config.js";

export const pool = new Pool({ connectionString: config.databaseUrl });

export interface QueryResult<Row> {
  rows: Row[];
}

/** The subset of `pg`'s `Pool`/`PoolClient`/`pg-mem` adapter surface our code depends on. */
export interface Queryable {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<Row>>;
}

export interface TransactionClient extends Queryable {
  release(): void;
}

export interface PoolLike {
  connect(): Promise<TransactionClient>;
}

/**
 * Runs `fn` inside a BEGIN/COMMIT transaction, issuing ROLLBACK and
 * rethrowing on any failure. Services take a `PoolLike` so tests can inject
 * a fake/in-memory pool instead of the real network-backed `pool` above.
 */
export async function withTransaction<T>(
  db: PoolLike,
  fn: (client: Queryable) => Promise<T>,
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
