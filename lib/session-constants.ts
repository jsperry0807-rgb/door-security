/**
 * Session constants shared by the proxy (which must stay dependency-free) and
 * the session module.
 */
export const SESSION_COOKIE = "door_security_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
