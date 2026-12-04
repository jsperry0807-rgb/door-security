"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Button that opens the browser print dialog.
 *
 * Client-side because `window.print()` is not available during server
 * rendering; the surrounding pages hide navigation and controls with
 * `print:hidden` so only report content reaches paper.
 */
export function PrintButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      <Printer className="size-4" aria-hidden />
      Print
    </Button>
  );
}
