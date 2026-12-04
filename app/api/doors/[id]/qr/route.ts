import { NextResponse } from "next/server";
import QRCode from "qrcode";

import { guarded, requirePermission } from "@/lib/authz";
import { appBaseUrl } from "@/lib/base-url";
import { getDoorAdmin } from "@/lib/doors";

/**
 * `GET /api/doors/:id/qr` — QR code for a door, as SVG so it prints sharply
 * at any size.
 *
 * Requires `doors:manage`: the code encodes a URL, but it is still inventory
 * metadata, not public signage. The payload is a URL with the door code — never
 * a credential. Scanning it identifies a door; it does not prove anyone was
 * standing there.
 *
 * Path parameter `id` is the door UUID. The QR target is built from
 * `appBaseUrl()`, so a printed label always points at the public host.
 *
 * @param _request - Unused; the route takes no query parameters or body.
 * @param context - Provides the awaited route `params`, including `id`.
 * @returns `200` with `image/svg+xml`, `404` `{ error }` for an unknown door,
 *   or the `401`/`403` JSON produced by `guarded`.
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

    const base = appBaseUrl();
    const target = `${base}/inspect?door=${encodeURIComponent(door.code)}`;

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
