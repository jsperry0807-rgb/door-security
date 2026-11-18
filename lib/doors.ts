import { and, eq, sql } from "drizzle-orm";

import { getDb } from "./db";
import { logAudit } from "./audit";
import { doors, floors } from "../db/schema";

export const DOOR_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export type DoorFailure =
  | "not-found"
  | "duplicate-code"
  | "invalid-code"
  | "invalid-marker"
  | "no-floor";

export type DoorResult<T> = { ok: true; data: T } | { ok: false; error: DoorFailure };

export const DOOR_ERROR_MESSAGES: Record<DoorFailure, string> = {
  "not-found": "That door no longer exists.",
  "duplicate-code": "Another door already uses that code.",
  "invalid-code":
    "Door codes may contain letters, digits, dots, underscores, and dashes (1–32 characters).",
  "invalid-marker": "Plan coordinates must be between 0 and 1.",
  "no-floor": "Choose a floor for this door.",
};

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

export async function listFloors() {
  return getDb().select().from(floors).orderBy(floors.name);
}

function normalizeMarker(value: number | null): number | null {
  if (value === null) return null;
  return Math.round(value * 10_000) / 10_000;
}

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
