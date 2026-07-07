// Shared input validation helpers.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// UUID path params must be validated before hitting the DB -- otherwise a
// malformed id makes Postgres throw on the ::uuid cast and returns a bare 500
// instead of a clean 404.
export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}
