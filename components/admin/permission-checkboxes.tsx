"use client";

import * as React from "react";

/**
 * Permission checkboxes. A checkbox group rather than multi-select because the
 * five capabilities are independent and each needs to be visible and labelled.
 *
 * All boxes share `name="permissions"`, so a form post yields a `FormData`
 * entry per checked permission. Each option is a `<label>` wrapping the input,
 * giving a large hit target, and shows the raw permission key plus an optional
 * human description.
 *
 * **Props:**
 * - `permissions` — Permission keys to render, in display order.
 * - `selected` — Keys checked on first render (uncontrolled defaults).
 * - `descriptions` — Optional per-key helper text.
 */
export function PermissionCheckboxes({
  permissions,
  selected = [],
  descriptions,
}: {
  permissions: readonly string[];
  selected?: string[];
  descriptions?: Record<string, string>;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {permissions.map((permission) => (
        <label
          key={permission}
          className="flex items-start gap-2 rounded-lg border p-2.5 text-sm hover:bg-muted/50"
        >
          <input
            type="checkbox"
            name="permissions"
            value={permission}
            defaultChecked={selected.includes(permission)}
            className="mt-0.5 size-4"
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-mono text-xs font-medium">{permission}</span>
            {descriptions?.[permission] ? (
              <span className="text-xs text-muted-foreground">
                {descriptions[permission]}
              </span>
            ) : null}
          </span>
        </label>
      ))}
    </div>
  );
}
