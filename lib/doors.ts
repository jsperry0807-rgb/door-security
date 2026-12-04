import { and, eq, sql } from "drizzle-orm";

import { getDb } from "./db";
import { logAudit } from "./audit";
import { doors, floors } from "../db/schema";

/**
 * Allowed door code shape: 1–32 characters, starting alphanumeric, then letters,
 * digits, dots, underscores, or dashes.
 *
 * Codes appear in QR URLs and labels, so the character set is deliberately
 * conservative and the pattern is mirrored by a `lower(code)` unique index.
 */
export const DOOR_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

/**
 * Machine-readable reason a door management operation was refused.
 *
 * Values map to user copy through `DOOR_ERROR_MESSAGES` and never carry SQL or
 * internal detail.
 */
export type DoorFailure =
  | "not-found"
  | "duplicate-code"
  | "invalid-code"
  | "invalid-marker"
  | "no-floor";

/**
 * Discriminated result for door administration calls.
 *
 * Failures are returned, not thrown, so server actions can render a field-level
 * message; only unexpected database errors escape.
 */
export type DoorResult<T> = { ok: true; data: T } | { ok: false; error: DoorFailure };

/**
 * User-facing copy for each `DoorFailure`.
 *
 * Kept beside the failure union so a new reason is a type error here until a
 * message exists.
 */
export const DOOR_ERROR_MESSAGES: Record<DoorFailure, string> = {
  "not-found": "That door no longer exists.",
  "duplicate-code": "Another door already uses that code.",
  "invalid-code":
    "Door codes may contain letters, digits, dots, underscores, and dashes (1–32 characters).",
  "invalid-marker": "Plan coordinates must be between 0 and 1.",
  "no-floor": "Choose a floor for this door.",
};

/**
 * A door as rendered by the admin table, joined to its floor name.
 *
 * `markerX`/`markerY` are normalized `0..1` plan coordinates, or null when the
 * door has not been placed on its floor plan yet.
 */
export type DoorAdminItem = {
  id: string;
  code: string;
  label: string;
  room: string | null;
  floorId: string;
  floorName: string;
  isActive: boolean;
  markerX: number | null;
  markerY: number | null;
};

/**
 * Lists doors for the admin table, optionally filtered.
 *
 * The filter is matched case-insensitively against code, label, and room; a
 * whitespace-only query lists everything. Only doors on existing floors are
 * returned because of the inner join. Ordered by code.
 *
 * @param query - Free-text filter.
 * @returns Door rows with their floor names.
 */
export async function listDoorsAdmin(query = ""): Promise<DoorAdminItem[]> {
  const term = `%${query.trim().toLowerCase()}%`;

  const rows = await getDb()
    .select({
      id: doors.id,
      code: doors.code,
      label: doors.label,
      room: doors.room,
      floorId: doors.floorId,
      floorName: floors.name,
      isActive: doors.isActive,
      markerX: doors.markerX,
      markerY: doors.markerY,
    })
    .from(doors)
    .innerJoin(floors, eq(floors.id, doors.floorId))
    .where(
      query.trim() === ""
        ? sql`true`
        : sql`(lower(${doors.code}) like ${term} or lower(${doors.label}) like ${term} or lower(coalesce(${doors.room}, '')) like ${term})`,
    )
    .orderBy(doors.code);

  return rows;
}

/**
 * Loads one door for editing.
 *
 * @param id - Door id.
 * @returns The door with its floor name, or null when it does not exist.
 */
export async function getDoorAdmin(id: string): Promise<DoorAdminItem | null> {
  const rows = await getDb()
    .select({
      id: doors.id,
      code: doors.code,
      label: doors.label,
      room: doors.room,
      floorId: doors.floorId,
      floorName: floors.name,
      isActive: doors.isActive,
      markerX: doors.markerX,
      markerY: doors.markerY,
    })
    .from(doors)
    .innerJoin(floors, eq(floors.id, doors.floorId))
    .where(eq(doors.id, id))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * Lists every floor, ordered by name.
 *
 * Backs the floor picker on the door form. Floors are reference data and are
 * seeded rather than managed through the UI.
 */
export async function listFloors() {
  return getDb().select().from(floors).orderBy(floors.name);
}

/**
 * Rounds a marker coordinate to four decimal places for stable storage.
 *
 * Four decimals is roughly sub-centimetre on a typical floor plan and prevents
 * floating-point noise from producing bogus diff entries.
 *
 * @param value - Raw coordinate or null when unplaced.
 * @returns The rounded value, or null unchanged.
 */
function normalizeMarker(value: number | null): number | null {
  if (value === null) return null;
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Creates a door after validating its code, marker, and floor.
 *
 * Code uniqueness is case-insensitive (`lower(code)`), matching the unique index,
 * so "d114" cannot be added beside "D114". Markers must fall inside the unit
 * square, or be null for "not placed". The insert and its audit row commit in
 * one transaction.
 *
 * @param input.actorUserId - Administrator performing the create, for audit.
 * @param input.code - Door code; trimmed and validated.
 * @param input.label - Display label; falls back to the code when blank.
 * @param input.room - Optional room name; blank becomes null.
 * @param input.floorId - Floor the door belongs to.
 * @param input.markerX - Normalized x coordinate, or null.
 * @param input.markerY - Normalized y coordinate, or null.
 * @returns The new door's id, or a typed `DoorFailure`.
 */
export async function createDoor(input: {
  actorUserId: string;
  code: string;
  label: string;
  room?: string;
  floorId: string;
  markerX?: number | null;
  markerY?: number | null;
}): Promise<DoorResult<{ id: string }>> {
  const code = input.code.trim();
  if (!DOOR_CODE_PATTERN.test(code)) return { ok: false, error: "invalid-code" };

  const markerX = normalizeMarker(input.markerX ?? null);
  const markerY = normalizeMarker(input.markerY ?? null);
  if (
    (markerX !== null && (markerX < 0 || markerX > 1)) ||
    (markerY !== null && (markerY < 0 || markerY > 1))
  ) {
    return { ok: false, error: "invalid-marker" };
  }

  const db = getDb();
  const [floor] = await db
    .select({ id: floors.id })
    .from(floors)
    .where(eq(floors.id, input.floorId))
    .limit(1);
  if (!floor) return { ok: false, error: "no-floor" };

  const existing = await db
    .select({ id: doors.id })
    .from(doors)
    .where(sql`lower(${doors.code}) = ${code.toLowerCase()}`)
    .limit(1);
  if (existing[0]) return { ok: false, error: "duplicate-code" };

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(doors)
      .values({
        code,
        label: input.label.trim() || code,
        room: input.room?.trim() || null,
        floorId: input.floorId,
        markerX,
        markerY,
        isActive: true,
      })
      .returning({ id: doors.id });

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: "door.create",
        entityType: "door",
        entityId: created.id,
        after: { code, label: input.label, room: input.room, markerX, markerY },
      },
      tx,
    );

    return { ok: true as const, data: { id: created.id } };
  });
}

/**
 * Updates an existing door's editable fields.
 *
 * The duplicate-code check excludes the door being edited, so re-saving an
 * unchanged code is allowed. Validation mirrors `createDoor`; the old and new
 * values are written to the audit log in the same transaction.
 *
 * @param input.actorUserId - Administrator performing the change, for audit.
 * @param input.id - Door to update.
 * @param input.code - New code; trimmed and validated.
 * @param input.label - New label; falls back to the code when blank.
 * @param input.room - Optional room name; blank becomes null.
 * @param input.floorId - Floor the door belongs to.
 * @param input.markerX - Normalized x coordinate, or null.
 * @param input.markerY - Normalized y coordinate, or null.
 * @returns The door id, or `not-found`/`invalid-*`/`duplicate-code`.
 */
export async function updateDoor(input: {
  actorUserId: string;
  id: string;
  code: string;
  label: string;
  room?: string;
  floorId: string;
  markerX: number | null;
  markerY: number | null;
}): Promise<DoorResult<{ id: string }>> {
  const code = input.code.trim();
  if (!DOOR_CODE_PATTERN.test(code)) return { ok: false, error: "invalid-code" };

  const markerX = normalizeMarker(input.markerX);
  const markerY = normalizeMarker(input.markerY);
  if (
    (markerX !== null && (markerX < 0 || markerX > 1)) ||
    (markerY !== null && (markerY < 0 || markerY > 1))
  ) {
    return { ok: false, error: "invalid-marker" };
  }

  const db = getDb();

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(doors)
      .where(eq(doors.id, input.id))
      .limit(1);

    if (!current) return { ok: false as const, error: "not-found" as const };

    const clash = await tx
      .select({ id: doors.id })
      .from(doors)
      .where(
        and(
          sql`lower(${doors.code}) = ${code.toLowerCase()}`,
          sql`${doors.id} <> ${input.id}`,
        ),
      )
      .limit(1);
    if (clash[0]) return { ok: false as const, error: "duplicate-code" as const };

    await tx
      .update(doors)
      .set({
        code,
        label: input.label.trim() || code,
        room: input.room?.trim() || null,
        floorId: input.floorId,
        markerX,
        markerY,
      })
      .where(eq(doors.id, input.id));

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: "door.update",
        entityType: "door",
        entityId: input.id,
        before: {
          code: current.code,
          label: current.label,
          room: current.room,
          markerX: current.markerX,
          markerY: current.markerY,
        },
        after: { code, label: input.label, room: input.room, markerX, markerY },
      },
      tx,
    );

    return { ok: true as const, data: { id: input.id } };
  });
}

/**
 * Doors are disabled, never deleted: inspections reference them, and a QR code
 * that has already been printed must remain explainable.
 *
 * The toggle and its audit row commit together. Re-enabling logs `door.update`,
 * disabling logs `door.disable`.
 *
 * @param input.actorUserId - Administrator performing the change, for audit.
 * @param input.id - Door to toggle.
 * @param input.isActive - Desired state.
 * @returns The applied state, or `not-found`.
 */
export async function setDoorActive(input: {
  actorUserId: string;
  id: string;
  isActive: boolean;
}): Promise<DoorResult<{ isActive: boolean }>> {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: doors.id, isActive: doors.isActive, code: doors.code })
      .from(doors)
      .where(eq(doors.id, input.id))
      .limit(1);

    if (!current) return { ok: false as const, error: "not-found" as const };

    await tx
      .update(doors)
      .set({ isActive: input.isActive })
      .where(eq(doors.id, input.id));

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: input.isActive ? "door.update" : "door.disable",
        entityType: "door",
        entityId: input.id,
        before: { isActive: current.isActive },
        after: { isActive: input.isActive },
      },
      tx,
    );

    return { ok: true as const, data: { isActive: input.isActive } };
  });
}
