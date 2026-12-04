import {
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Permission keys are capabilities, not roles. `inspections:create` says nothing
 * about `reports:read`. Every key must be enforced on the server.
 *
 * This object is the single source of truth for the key strings; the
 * `permissions` table is seeded from the same values.
 */
export const PERMISSION_KEYS = {
  INSPECTIONS_CREATE: "inspections:create",
  REPORTS_READ: "reports:read",
  REPORTS_EXPORT: "reports:export",
  USERS_MANAGE: "users:manage",
  DOORS_MANAGE: "doors:manage",
} as const;

/** Union of every valid capability string, derived from `PERMISSION_KEYS`. */
export type PermissionKey =
  (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS];

/**
 * The only two inspection outcomes.
 *
 * Using a database enum keeps bad statuses out of the append-only history; the
 * API validates the same two values before insert.
 */
export const inspectionStatus = pgEnum("inspection_status", [
  "secured",
  "not_secured",
]);

/**
 * Provisioned staff accounts.
 *
 * Accounts are created by administrators, never by self-service. Removal is
 * soft (`deletedAt`) so inspections and audit rows keep a valid actor
 * reference. The unique indexes enforce case-insensitive email and at most one
 * account per Entra object id.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Entra ID object id; null for local dev identities. */
    externalIdentityId: text("external_identity_id"),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Set when removed from the app; the row stays so history keeps its actor. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("users_email_lower_unique").on(sql`lower(${t.email})`),
    uniqueIndex("users_external_identity_unique").on(t.externalIdentityId),
  ],
);

/**
 * Catalogue of capability definitions.
 *
 * Exists so `user_permissions.permission_key` can be a foreign key with
 * `onDelete: "restrict"`, preventing a key from being granted but undefined.
 * Rows are seeded from `PERMISSION_KEYS`.
 */
export const permissions = pgTable("permissions", {
  key: text("key").primaryKey(),
  description: text("description").notNull(),
});

/**
 * Capability grants, one row per user/key pair.
 *
 * The composite primary key makes a duplicate grant impossible. Deleting a user
 * cascades their grants; deleting a permission definition is restricted while
 * grants exist. `grantedBy` records which administrator handed out the key.
 */
export const userPermissions = pgTable(
  "user_permissions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permissionKey: text("permission_key")
      .notNull()
      .references(() => permissions.key, { onDelete: "restrict" }),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    grantedBy: uuid("granted_by").references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.permissionKey] })],
);

/**
 * Physical floors with their plan image.
 *
 * `floorplanAssetPath` points at the raster plan; marker coordinates on doors
 * are normalized against `planWidth`/`planHeight` so the plan can be resized
 * without touching door rows. `version` allows cache-busting a replaced image.
 */
export const floors = pgTable("floors", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  building: text("building").notNull(),
  floorplanAssetPath: text("floorplan_asset_path").notNull(),
  /** Intrinsic pixel size of the plan image; markers are normalized 0..1. */
  planWidth: integer("plan_width").notNull(),
  planHeight: integer("plan_height").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Doors that can be inspected.
 *
 * `code` is what QR labels encode and what staff type, so the unique index is on
 * `lower(code)` — "D114" and "d114" are the same door. Doors are disabled, never
 * deleted, so already-printed labels remain explainable. Marker coordinates are
 * normalized `0..1` and constrained by a check.
 */
export const doors = pgTable(
  "doors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stable identifier used in QR URLs. Never reused after a door is retired. */
    code: text("code").notNull(),
    label: text("label").notNull(),
    room: text("room"),
    floorId: uuid("floor_id")
      .notNull()
      .references(() => floors.id),
    /** Normalized plan coordinates, origin top-left; null = not placed yet. */
    markerX: doublePrecision("marker_x"),
    markerY: doublePrecision("marker_y"),
    /** Reserved for a future vector plan; unused with the raster plan. */
    svgMarkerId: text("svg_marker_id"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Case-insensitive, matching the duplicate check in lib/doors.ts: "D114"
    // and "d114" are the same door code.
    uniqueIndex("doors_code_lower_unique").on(sql`lower(${t.code})`),
    index("doors_floor_active_idx").on(t.floorId, t.isActive),
    check(
      "doors_marker_in_unit_range",
      sql`(${t.markerX} is null or (${t.markerX} >= 0 and ${t.markerX} <= 1))
        and (${t.markerY} is null or (${t.markerY} >= 0 and ${t.markerY} <= 1))`,
    ),
  ],
);

/**
 * Append-only history of door checks.
 *
 * `inspectedAt` defaults in the database so the server clock, not the client,
 * sets the time. `submissionId` carries a client idempotency key; the unique
 * index turns a double submit into a no-op instead of a second row. Reverse
 * indexes exist for door history and global recency queries.
 */
export const inspections = pgTable(
  "inspections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    doorId: uuid("door_id")
      .notNull()
      .references(() => doors.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    status: inspectionStatus("status").notNull(),
    /** Server timestamp, UTC. The client never supplies this. */
    inspectedAt: timestamp("inspected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Client idempotency key; the unique index makes a double submit a no-op. */
    submissionId: uuid("submission_id").notNull(),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("inspections_submission_unique").on(t.submissionId),
    index("inspections_door_time_idx").on(t.doorId, t.inspectedAt.desc()),
    index("inspections_time_idx").on(t.inspectedAt.desc()),
  ],
);

/**
 * Opaque server-side sessions.
 *
 * The cookie holds only `sessionToken`; user identity and permissions are
 * re-read through the `users` join on every request, so disabling an account or
 * deleting its sessions revokes access immediately. `expires` is checked against
 * the database clock.
 */
export const sessions = pgTable(
  "sessions",
  {
    /** Opaque random token; this is the value of the session cookie. */
    sessionToken: text("session_token").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("sessions_user_id_idx").on(t.userId),
    index("sessions_expires_idx").on(t.expires),
  ],
);

/** Microsoft Entra ID account linkage (one row per provider account). */export const accounts = pgTable(
  "accounts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refreshToken: text("refresh_token"),
    accessToken: text("access_token"),
    expiresAt: integer("expires_at"),
    tokenType: text("token_type"),
    scope: text("scope"),
    idToken: text("id_token"),
    sessionState: text("session_state"),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index("accounts_user_id_idx").on(t.userId),
  ],
);

/**
 * Rate-limit ledger for inspection submissions. Kept separate from
 * `inspections` so that (a) rejected attempts never pollute the append-only
 * history and (b) the counter rows can be pruned.
 *
 * Rows are written when a submission succeeds; the limit itself is counted per
 * user over a rolling window using `attemptedAt`.
 */
export const submissionAttempts = pgTable(
  "submission_attempts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("submission_attempts_user_time_idx").on(t.userId, t.attemptedAt.desc()),
  ],
);

/**
 * Sign-in attempt ledger. Only the local development provider writes here, but
 * the rule is generic: repeated guesses get throttled before they reach a
 * password comparison.
 *
 * Only `succeeded = false` rows count toward the limit; a successful attempt is
 * recorded for diagnostics but never locks the user out.
 */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    email: text("email").notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    succeeded: boolean("succeeded").notNull().default(false),
  },
  (t) => [index("login_attempts_email_time_idx").on(t.email, t.attemptedAt.desc())],
);

/**
 * Tamper-evident trail of privileged changes.
 *
 * `action` uses the `AuditAction` union, `before`/`after` hold JSON snapshots,
 * and `occurredAt` defaults in the database. Indexes support both newest-first
 * listing and per-entity history. Rows are written in the same transaction as
 * the mutation they describe.
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_events_occurred_idx").on(t.occurredAt.desc()),
    index("audit_events_entity_idx").on(t.entityType, t.entityId),
  ],
);

/** Row shape of `users` as selected from the database. */
export type User = typeof users.$inferSelect;
/** Row shape of `doors` as selected from the database. */
export type Door = typeof doors.$inferSelect;
/** Row shape of `floors` as selected from the database. */
export type Floor = typeof floors.$inferSelect;
/** Row shape of `inspections` as selected from the database. */
export type Inspection = typeof inspections.$inferSelect;
/** Row shape of `audit_events` as selected from the database. */
export type AuditEvent = typeof auditEvents.$inferSelect;
/** The two valid inspection outcomes, matching the database enum. */
export type InspectionStatus = (typeof inspectionStatus.enumValues)[number];
