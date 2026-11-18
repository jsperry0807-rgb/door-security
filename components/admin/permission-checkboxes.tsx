"use client";

import * as React from "react";

/**
 * Permission checkboxes. A checkbox group rather than multi-select because the
 * five capabilities are independent and each needs to be visible and labelled.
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
