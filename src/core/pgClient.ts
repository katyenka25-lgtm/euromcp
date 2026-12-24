/**
 * Minimal SQL runner abstraction so the Postgres stores can be unit-tested with a mock
 * and run against real Postgres (Netlify Database) via "pg".
 */
export interface SqlRunner {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export type StorageBackend = "postgres" | "netlify-blobs" | "memory";

let poolPromise: Promise<SqlRunner> | undefined;

/** Lazily create a pooled pg runner for the given connection string (shared across invocations). */
export function pgRunner(connectionString: string): Promise<SqlRunner> {
  if (!poolPromise) {
    poolPromise = (async () => {
      const pg = await import("pg");
      const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
      const pool = new Pool({
        connectionString,
        max: 3,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 8_000,
        ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
      });
      pool.on("error", () => { /* idle client errors must not crash the function */ });
      return {
        async query<T>(text: string, params?: unknown[]) {
          const res = await pool.query(text, params);
          return res.rows as T[];
        },
      };
    })();
  }
  return poolPromise;
}
