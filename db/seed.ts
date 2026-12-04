/**
 * Local development seed.
 *
 * Sample users, one floor, a handful of sample doors, and ~45 days of example
 * inspections. Safe to re-run: every row is upserted, and inspection seeds use
 * deterministic submission ids so they never duplicate.
 *
 * No passwords are written here. Dev sign-in (Phase 1) uses DEV_AUTH_PASSWORD.
 *
 * Run with `pnpm db:seed` (or `pnpm exec tsx db/seed.ts`). Reads the floorplan
 * metadata from `assets/floorplan/floorplan.json` and `.env.local` (optional);
 * writes to the database named by `DATABASE_URL`.
 *
 * Idempotent and non-destructive: the permissions catalog is updated in place,
 * the floor is created only when missing, users are matched by lowercased email,
 * their permission grants are replaced, doors are upserted by `code`, and sample
 * inspections are inserted with `onConflictDoNothing` on `submissionId`.
 *
 * Environment toggles:
 *   - `SEED_DEMO_ACCOUNTS=0` skips the five `@example.edu` identities.
 *   - `SEED_SAMPLE_DATA=0` skips the sample doors and their inspections.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { eq, sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import {
  PERMISSION_KEYS,
  doors,
  floors,
  inspections,
  permissions,
  userPermissions,
  users,
} from "./schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local is optional when DATABASE_URL is already exported.
}

/**
 * Human-readable descriptions for the seeded permission catalog.
 *
 * Keys mirror `PERMISSION_KEYS` in `db/schema`; the values are shown in the
 * user-administration UI, so they are reused as the upsert payload for the
 * `permissions` table rather than being duplicated elsewhere.
 */
const PERMISSION_DESCRIPTIONS: Record<string, string> = {
  [PERMISSION_KEYS.INSPECTIONS_CREATE]:
    "Submit door inspections (secured / not secured).",
  [PERMISSION_KEYS.REPORTS_READ]:
    "Open the reports dashboard, door history, and report APIs.",
  [PERMISSION_KEYS.REPORTS_EXPORT]:
    "Export reports to CSV. Independent of reports:read.",
  [PERMISSION_KEYS.USERS_MANAGE]:
    "Add, disable, reactivate users and change permissions.",
  [PERMISSION_KEYS.DOORS_MANAGE]:
    "Add, edit, disable doors and print QR codes.",
};

/**
 * Shape of one demo identity in `SEED_USERS`.
 *
 * `permissions` holds permission keys from `PERMISSION_KEYS`; the seed replaces
 * the user's grants with exactly this list on every run.
 */
type SeedUser = {
  email: string;
  displayName: string;
  isActive: boolean;
  permissions: string[];
};

/**
 * Five identities that cover the permission matrix in the requirements:
 * reporter only, viewer only, viewer + export, admin, and a disabled admin.
 */
const SEED_USERS: SeedUser[] = [
  {
    email: "reporter@example.edu",
    displayName: "Riley Reporter",
    isActive: true,
    permissions: [PERMISSION_KEYS.INSPECTIONS_CREATE],
  },
  {
    email: "viewer@example.edu",
    displayName: "Val Viewer",
    isActive: true,
    permissions: [PERMISSION_KEYS.REPORTS_READ],
  },
  {
    email: "exporter@example.edu",
    displayName: "Emerson Exporter",
    isActive: true,
    permissions: [PERMISSION_KEYS.REPORTS_READ, PERMISSION_KEYS.REPORTS_EXPORT],
  },
  {
    email: "admin@example.edu",
    displayName: "Alex Administrator",
    isActive: true,
    permissions: Object.values(PERMISSION_KEYS),
  },
  {
    email: "inactive@example.edu",
    displayName: "Ines Inactive",
    isActive: false,
    permissions: Object.values(PERMISSION_KEYS),
  },
];

/**
 * Sample doors only. Codes are real codes visible on the ECTS plan, but the
 * full ~300-door list must come from door administration (or a CSV import) —
 * this set exists so the UI has something to render during development.
 * Coordinates are intentionally null: markers are placed in Phase 5.
 */
const SEED_DOORS: Array<{
  code: string;
  label: string;
  room: string;
  markerX: number;
  markerY: number;
}> = [
  { code: "A145", label: "Health Theory", room: "A145", markerX: 0.08, markerY: 0.42 },
  { code: "B138", label: "Nurse", room: "B138", markerX: 0.16, markerY: 0.38 },
  { code: "C140", label: "Corridor", room: "C140", markerX: 0.24, markerY: 0.47 },
  { code: "C144", label: "Culinary", room: "C144", markerX: 0.32, markerY: 0.52 },
  { code: "C146", label: "Boys Restroom", room: "C146", markerX: 0.4, markerY: 0.44 },
  { code: "C147", label: "Girls Restroom", room: "C147", markerX: 0.48, markerY: 0.56 },
  { code: "D110", label: "Emergency & Protective Services", room: "D110", markerX: 0.56, markerY: 0.49 },
  { code: "D112", label: "Precision Machining", room: "D112", markerX: 0.64, markerY: 0.41 },
  { code: "D114", label: "IT Manager", room: "D114", markerX: 0.72, markerY: 0.53 },
  { code: "D116", label: "Office", room: "D116", markerX: 0.8, markerY: 0.46 },
  { code: "D117", label: "Precision Theory", room: "D117", markerX: 0.88, markerY: 0.58 },
  { code: "D118", label: "Locker Room", room: "D118", markerX: 0.94, markerY: 0.5 },
  { code: "D122", label: "Storage", room: "D122", markerX: 0.12, markerY: 0.62 },
  { code: "D140", label: "Door 140", room: "D140", markerX: 0.28, markerY: 0.66 },
  { code: "D143", label: "Office", room: "D143", markerX: 0.44, markerY: 0.7 },
  { code: "D144", label: "Locker Room", room: "D144", markerX: 0.6, markerY: 0.64 },
  { code: "D150", label: "Storage", room: "D150", markerX: 0.76, markerY: 0.68 },
];

/**
 * A small, fast, deterministic PRNG (mulberry32).
 *
 * Returns a generator that yields floats in `[0, 1)`. Used instead of
 * `Math.random` so reseeding the database reproduces the exact same inspection
 * history every time.
 *
 * @param seed 32-bit integer seed; the seed script uses a fixed value.
 * @returns A zero-argument function returning the next pseudo-random float.
 */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derives a stable, UUID-shaped id from an arbitrary string.
 *
 * Hashing the input means the same seed label always maps to the same
 * `submissionId`, so re-running the seed cannot create duplicate inspections.
 * The version/variant bits are rewritten to look like a v5 UUID.
 *
 * @param input Stable string such as `seed-<doorIndex>-<day>-<n>`.
 * @returns A deterministic UUID string.
 */
function deterministicUuid(input: string): string {
  const h = createHash("sha1").update(input).digest("hex");
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    `5${h.slice(13, 16)}`,
    ((Number.parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) +
      h.slice(18, 20),
    h.slice(20, 32),
  ].join("-");
}

/**
 * Sample doors and inspections are separate from the accounts and floor, so a
 * real deployment can seed users/floor without the demo hallway.
 * Set SEED_SAMPLE_DATA=0 to skip them.
 */
const SEED_SAMPLE_DATA = process.env.SEED_SAMPLE_DATA !== "0";

/**
 * The five `@example.edu` identities exist so the permission matrix can be
 * exercised locally. Production wants the floor and the permission catalog but
 * no pretend accounts, so `SEED_DEMO_ACCOUNTS=0` skips them.
 */
const SEED_DEMO_ACCOUNTS = process.env.SEED_DEMO_ACCOUNTS !== "0";

/**
 * Inserts the permission catalog, floor, demo users, sample doors, and sample
 * inspections in that order, then prints a summary.
 *
 * Each section is idempotent; see the file-level comment for the toggles. The
 * floor is read from `assets/floorplan/floorplan.json` so the plan dimensions
 * stay in sync with the UI.
 *
 * @throws If the floorplan file is missing or `DATABASE_URL` is not configured.
 */
async function main(): Promise<void> {
  const db = getDb();
  const floorplan = JSON.parse(
    readFileSync(join(process.cwd(), "assets/floorplan/floorplan.json"), "utf8"),
  ) as {
    floors: Array<{
      id: string;
      name: string;
      building: string;
      asset: string;
      width: number;
      height: number;
    }>;
  };
  const plan = floorplan.floors[0];

  // --- permissions catalog --------------------------------------------------
  for (const [key, description] of Object.entries(PERMISSION_DESCRIPTIONS)) {
    await db
      .insert(permissions)
      .values({ key, description })
      .onConflictDoUpdate({ target: permissions.key, set: { description } });
  }

  // --- floor ---------------------------------------------------------------
  let floor = (
    await db.select().from(floors).where(eq(floors.name, plan.name)).limit(1)
  )[0];

  if (!floor) {
    [floor] = await db
      .insert(floors)
      .values({
        name: plan.name,
        building: plan.building,
        floorplanAssetPath: "/floorplans/ects-hallway-native.jpg",
        planWidth: plan.width,
        planHeight: plan.height,
        version: 1,
      })
      .returning();
  }

  // --- users + grants -------------------------------------------------------
  const userIds = new Map<string, string>();
  const seedUsers = SEED_DEMO_ACCOUNTS ? SEED_USERS : [];

  for (const seedUser of seedUsers) {
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${seedUser.email}`)
      .limit(1);

    let userId = existing?.id;

    if (userId) {
      await db
        .update(users)
        .set({
          displayName: seedUser.displayName,
          isActive: seedUser.isActive,
        })
        .where(eq(users.id, userId));
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          email: seedUser.email,
          displayName: seedUser.displayName,
          isActive: seedUser.isActive,
          lastSignInAt: seedUser.isActive
            ? new Date(Date.now() - 1000 * 60 * 60 * 26)
            : null,
        })
        .returning({ id: users.id });

      userId = inserted.id;
    }

    userIds.set(seedUser.email, userId);

    await db
      .delete(userPermissions)
      .where(eq(userPermissions.userId, userId));

    await db.insert(userPermissions).values(
      seedUser.permissions.map((permissionKey) => ({
        userId,
        permissionKey,
        grantedBy: null,
      })),
    );
  }

  // --- doors ---------------------------------------------------------------
  const doorIds: string[] = [];

  if (SEED_SAMPLE_DATA) {
    for (const seedDoor of SEED_DOORS) {
      const [door] = await db
        .insert(doors)
        .values({
          code: seedDoor.code,
          label: seedDoor.label,
          room: seedDoor.room,
          floorId: floor.id,
          markerX: seedDoor.markerX,
          markerY: seedDoor.markerY,
        })
        .onConflictDoUpdate({
          target: doors.code,
          set: {
            label: seedDoor.label,
            room: seedDoor.room,
            markerX: seedDoor.markerX,
            markerY: seedDoor.markerY,
          },
        })
        .returning({ id: doors.id });

      doorIds.push(door.id);
    }
  }

  // --- sample inspections (last 45 days) ------------------------------------
  if (SEED_SAMPLE_DATA && userIds.size > 0 && doorIds.length > 0) {
    const rand = mulberry32(20261020);
    const reporters = [
      userIds.get("reporter@example.edu")!,
      userIds.get("admin@example.edu")!,
    ];
    const now = Date.now();
    const rows: Array<typeof inspections.$inferInsert> = [];

    for (let day = 44; day >= 0; day -= 1) {
      const inspectionsPerDay = 3 + Math.floor(rand() * 4);

      for (let n = 0; n < inspectionsPerDay; n += 1) {
        const doorIndex = Math.floor(rand() * doorIds.length);
        const hour = 7 + Math.floor(rand() * 9);
        const minute = Math.floor(rand() * 60);
        const at = new Date(now - day * 86_400_000);
        at.setHours(hour, minute, 0, 0);

        const notSecured = rand() < 0.12;

        rows.push({
          doorId: doorIds[doorIndex],
          userId: reporters[Math.floor(rand() * reporters.length)],
          status: notSecured ? "not_secured" : "secured",
          inspectedAt: at,
          submissionId: deterministicUuid(`seed-${doorIndex}-${day}-${n}`),
        });
      }
    }

    await db.insert(inspections).values(rows).onConflictDoNothing({
      target: inspections.submissionId,
    });
  }

  const [{ count: inspectionCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inspections);

  console.log(
    [
      "Seed complete.",
      `  users:        ${seedUsers.length}`,
      `  floor:        ${floor.name} (${plan.width}x${plan.height})`,
      `  doors:        ${doorIds.length}`,
      `  inspections:  ${inspectionCount}`,
    ].join("\n"),
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
