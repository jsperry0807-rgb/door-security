import { NextResponse } from "next/server";

import { guarded, requirePermission } from "@/lib/authz";
import { getReportSummary, resolveDateRange } from "@/lib/reports";

/**
 * CSV export. Gated on `reports:export`, which is a separate capability from
 * `reports:read` — a viewer can look at the dashboard and still be denied here.
 */

const COLUMNS = [
  "door_code",
  "label",
  "room",
  "inspections_in_range",
  "unsecured_in_range",
  "unsecured_pct",
  "latest_status",
  "latest_inspected_at_utc",
  "latest_outside_range",
] as const;

/**
 * CSV injection guard: a spreadsheet will execute a cell that starts with
 * one of these characters. Prefixing with an apostrophe neutralises it.
 *
 * Values are always quoted and embedded quotes are doubled, so a label or room
 * containing a comma or newline cannot break the row structure.
 *
 * @param value - Cell value; `null`/`undefined` become an empty string.
 * @returns A quoted, escaped CSV field.
 */
function escapeCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const guarded = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replace(/"/g, '""')}"`;
}

/**
 * `GET /api/reports/export` — CSV download of the summary data.
 *
 * Requires `reports:export`, a separate capability from `reports:read`: a
 * viewer may read the dashboard and still be denied here. Accepts the same
 * optional `from`/`to` query parameters as the summary route.
 *
 * Every cell passes through `escapeCell`, and rows use CRLF with a trailing
 * newline so Excel opens the file cleanly.
 *
 * @param request - Supplies the `from`/`to` query parameters.
 * @returns `200` with `text/csv`, an attachment filename derived from the
 *   range, and `no-store`; or `401`/`403` JSON when authorization fails.
 */
export async function GET(request: Request): Promise<Response> {
  return guarded(async () => {
    await requirePermission("reports:export");

    const url = new URL(request.url);
    const range = resolveDateRange({
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });

    const summary = await getReportSummary(range);

    const lines = [COLUMNS.join(",")];

    for (const door of summary.doors) {
      const pct =
        door.total === 0
          ? 0
          : Math.round((door.unsecured / door.total) * 1000) / 10;

      lines.push(
        [
          escapeCell(door.code),
          escapeCell(door.label),
          escapeCell(door.room ?? ""),
          String(door.total),
          String(door.unsecured),
          String(pct),
          escapeCell(door.latestStatus ?? "never_inspected"),
          escapeCell(door.latestAt ? door.latestAt.toISOString() : ""),
          escapeCell(
            door.latestAt
              ? door.latestAt < range.start || door.latestAt >= range.end
                ? "yes"
                : "no"
              : "",
          ),
        ].join(","),
      );
    }

    const csv = `${lines.join("\r\n")}\r\n`;
    const filename = `door-security-${range.from}_to_${range.to}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  });
}
