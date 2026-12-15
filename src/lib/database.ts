import { Pool } from "pg";

let pool: Pool | undefined;

export function database() {
  if (!pool) {
    const url = new URL(process.env.ZTT_PRACTICE_DATABASE_URL!);
    const ca = process.env.ZTT_PRACTICE_CA_BASE64;
    if (!ca && (url.searchParams.get("sslmode") !== "verify-full" ||
        url.searchParams.has("ssl") || url.searchParams.has("uselibpqcompat")))
      throw new Error("PostgreSQL requires verified TLS");
    if (ca) {
      // pg connection-string SSL parameters replace explicit TLS options.
      for (const key of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert"]) url.searchParams.delete(key);
    }
    pool = new Pool({ connectionString: url.href,
      ...(ca ? { ssl: { ca: Buffer.from(ca, "base64").toString("utf8"), rejectUnauthorized: true } } : {}),
      max: 3, connectionTimeoutMillis: 4000, idleTimeoutMillis: 10000, statement_timeout: 5000 });
    pool.on("error", () => console.error("database_pool_connection_failed"));
  }
  return pool;
}
