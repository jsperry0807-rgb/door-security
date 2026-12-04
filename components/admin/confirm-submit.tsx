"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

/**
 * Submit button that asks before performing a destructive or privileged action.
 * A native confirm keeps the flow dependency-free; the server re-checks the
 * permission regardless, so this is confirmation, not authorization.
 *
 * On click, a dismissed `window.confirm` calls `preventDefault()` and cancels
 * the submission. Accepting proceeds normally, so this works inside any plain
 * `<form action={...}>` with no state of its own.
 *
 * **Props:**
 * - `message` — Prompt shown in the native confirm dialog.
 * - `children` — Button label/content.
 * - `variant` — Button style; destructive by default.
 * - `size` — Button size; small by default.
 */
export function ConfirmSubmit({
  message,
  children,
  variant = "destructive",
  size = "sm",
}: {
  message: string;
  children: React.ReactNode;
  variant?: "default" | "destructive" | "outline" | "secondary" | "ghost";
  size?: "default" | "sm" | "lg" | "icon";
}) {
  return (
    <Button
      type="submit"
      variant={variant}
      size={size}
      onClick={(event) => {
        if (!window.confirm(message)) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </Button>
  );
}
