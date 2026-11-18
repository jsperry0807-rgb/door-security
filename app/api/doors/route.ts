import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { guarded, requireUser } from "@/lib/authz";
import { getDb } from "@/lib/db";
import { doors } from "@/db/schema";

/**
 * Any authenticated, active user may list active doors — the inspection form
 * needs this to populate its door dropdown. No report data is exposed here.
 */
export async function GET(): Promise<Response> {
  return guarded(async () => {
    await requireUser();

    const rows = await getDb()
      .select({
        code: doors.code,
        label: doors.label,
        room: doors.room,
      })
      .from(doors)
      .where(eq(doors.isActive, true))
      .orderBy(doors.code);

    return NextResponse.json({ doors: rows });
  });
}
