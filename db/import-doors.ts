/**
 * Import or update doors from CSV.
 *
 * Usage:
 *   pnpm db:import-doors db/doors.example.csv
 *
 * Columns: code,label,room,marker_x,marker_y
 *   - code       required, stable identifier used in QR URLs (A-101)
 *   - label      required, human label shown in the UI
 *   - room       optional room name/number
 *   - marker_x   optional 0..1 normalized plan coordinate
 *   - marker_y   optional 0..1 normalized plan coordinate
 *
 * Existing codes are updated (label/room/coordinates); new codes are inserted.
 * Door codes are never deleted here, because inspections reference them.
 *
 * Reads the CSV path from `argv[2]` and `.env.local` (optional); writes to the
 * database named by `DATABASE_URL`. It also reads the first row of `floors` and
 * fails when no floor exists (run `pnpm db:seed` first).
 *
 * Partially idempotent: re-running with the same file updates the same rows in
 * place instead of duplicating them. Invalid rows are skipped with a warning
 * and do not abort the import; the process exits non-zero only on fatal errors
 * such as a missing file, missing columns, or no database/floor.
 */
import { readFileSync } from "node:fs";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { closeDb, getDb } from "../lib/db";
import { doors, floors } from "./schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local is optional when DATABASE_URL is already exported.
}

/**
 * Parses one optional marker coordinate from a CSV cell.
 *
 * Empty strings become `null` (unplaced door). Otherwise the value must be a
 * finite number in `[0, 1]`, expressed as a normalized position on the plan.
 * Invalid input adds a validation issue instead of silently coercing.
 */
const coordinate = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (value === "") return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      ctx.addIssue({
        code: "custom",
        message: "must be empty or a number between 0 and 1",
      });
      return z.NEVER;
    }
    return parsed;
  });

/**
 * Validates one CSV data row after header mapping.
 *
 * `code` and `label` are required and length-capped to match the schema; `room`
 * defaults to an empty string; coordinates go through `coordinate`. A failed
 * parse is reported per line and the row is skipped.
 */
const rowSchema = z.object({
  code: z.string().trim().min(1, "code is required").max(32),
  label: z.string().trim().min(1, "label is required").max(160),
  room: z.string().trim().max(80).optional().default(""),
  marker_x: coordinate,
  marker_y: coordinate,
});

/**
 * Splits a single CSV line into fields, honoring RFC 4180-style quotes.
 *
 * Commas inside double quotes are literal, and a doubled `""` becomes one quote.
 * This is intentionally minimal — it does not span multiple lines — because the
 * expected files are simple, one-record-per-line exports.
 *
 * @param line One raw line of the CSV file.
 * @returns The field values, including trailing empty fields.
 */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];

    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  fields.push(current);
  return fields;
}

/**
 * Reads the CSV, validates each row, and upserts doors by `code`.
 *
 * Counts inserts, updates, and skipped rows and prints a one-line summary. The
 * first floor is used as the parent for every door.
 *
 * @throws If no path argument is given, the file has no data rows, a required
 * column is missing, no floor exists, or the database rejects a write.
 */
async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) {
    throw new Error("Usage: pnpm db:import-doors <file.csv>");
  }

  const lines = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");

  if (lines.length < 2) {
    throw new Error("CSV needs a header row and at least one data row.");
  }

  const header = splitCsvLine(lines[0]).map((column) =>
    column.trim().toLowerCase(),
  );
  const required = ["code", "label"];
  for (const column of required) {
    if (!header.includes(column)) {
      throw new Error(`CSV is missing required column: ${column}`);
    }
  }

  const db = getDb();
  const [floor] = await db.select().from(floors).limit(1);
  if (!floor) {
    throw new Error("No floor exists. Run `pnpm db:seed` first.");
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const values = splitCsvLine(lines[i]);
    const raw = Object.fromEntries(
      header.map((column, index) => [column, values[index] ?? ""]),
    );

    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) {
      skipped += 1;
      console.warn(
        `line ${i + 1}: skipped — ${parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`,
      );
      continue;
    }

    const row = parsed.data;
    const existing = await db
      .select({ id: doors.id })
      .from(doors)
      .where(eq(doors.code, row.code))
      .limit(1);

    if (existing[0]) {
      await db
        .update(doors)
        .set({
          label: row.label,
          room: row.room || null,
          floorId: floor.id,
          ...(row.marker_x !== null && row.marker_y !== null
            ? { markerX: row.marker_x, markerY: row.marker_y }
            : {}),
        })
        .where(eq(doors.id, existing[0].id));
      updated += 1;
    } else {
      await db.insert(doors).values({
        code: row.code,
        label: row.label,
        room: row.room || null,
        floorId: floor.id,
        markerX: row.marker_x,
        markerY: row.marker_y,
      });
      inserted += 1;
    }
  }

  console.log(
    `Doors imported: ${inserted} inserted, ${updated} updated, ${skipped} skipped.`,
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
