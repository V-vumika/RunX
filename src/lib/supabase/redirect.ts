/** Deliberately allow only known app destinations, without query strings or hashes. */
export function safeAuthNext(value: string | null) {
  return value === "/app/saved" ? value : "/app";
}
