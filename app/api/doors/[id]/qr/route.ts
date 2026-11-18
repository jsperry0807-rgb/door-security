import { NextResponse } from "next/server";
import QRCode from "qrcode";

import { guarded, requirePermission } from "@/lib/authz";
import { getDoorAdmin } from "@/lib/doors";

/**
 * QR code for a door, as SVG so it prints sharply at any size.
 *
 * The payload is a URL with the door code — never a credential. Scanning it
 * identifies a door; it does not prove anyone was standing there.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return guarded(async () => {
    await requirePermission("doors:manage");

    const { id } = await context.params;
    const door = await getDoorAdmin(id);
    if (!door) {
      return NextResponse.json({ error: "Door not found" }, { status: 404 });
    }

    const base = process.env.APP_BASE_URL ?? "http://localhost:3000";
    const target = `${base.replace(/\/$/, "")}/inspect?door=${encodeURIComponent(door.code)}`;

    const svg = await QRCode.toString(target, {
      type: "svg",
      margin: 1,
      width: 320,
      errorCorrectionLevel: "M",
    });

    return new Response(svg, {
      status: 200,
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  });
}
