/**
 * Session constants shared by the proxy (which must stay dependency-free) and
 * the session module.
 */

/**
 * Name of the HTTP-only cookie carrying the opaque session token.
 *
 * The proxy reads this cookie without importing the database layer.
 */
export const SESSION_COOKIE = "door_security_session";

/**
 * Session lifetime in milliseconds (12 hours).
 *
 * The cookie expiry and the `sessions.expires` row are both derived from this
 * value, so client and database agree on when a session ends.
 */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
