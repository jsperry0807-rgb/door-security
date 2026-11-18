"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

/**
 * Submit button that asks before performing a destructive or privileged action.
 * A native confirm keeps the flow dependency-free; the server re-checks the
 * permission regardless, so this is confirmation, not authorization.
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
