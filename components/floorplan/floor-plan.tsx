"use client";

import * as React from "react";
import { MapPin } from "lucide-react";

import { cn } from "@/lib/utils";

export type PlanDoor = {
  code: string;
  label: string;
  markerX: number | null;
  markerY: number | null;
};

type FloorPlanProps = {
  imageSrc: string;
  planWidth: number;
  planHeight: number;
  doors: PlanDoor[];
  selectedCode: string | null;
  onSelect?: (code: string) => void;
  className?: string;
  /** Optional text inside each marker (e.g. unsecured count in range). */
  labels?: Record<string, string>;
  /** Markers drawn in the alert style (e.g. doors unsecured in range). */
  alertCodes?: string[];
};

/**
 * Raster plan plus an absolutely positioned marker layer, because the source
 * plan is a scanned image rather than vector artwork (see the plan doc).
 *
 * The selected door gets a ring and a code chip; markers are real buttons so
 * the map is keyboard operable.
 */
export function FloorPlan({
  imageSrc,
  planWidth,
  planHeight,
  doors,
  selectedCode,
  onSelect,
  className,
  labels,
  alertCodes,
}: FloorPlanProps) {
  const [zoom, setZoom] = React.useState(1);

  const alertSet = React.useMemo(
    () => new Set(alertCodes ?? []),
    [alertCodes],
  );

  const placed = doors.filter(
    (door) => door.markerX !== null && door.markerY !== null,
  );
  const unplaced = doors.length - placed.length;

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {placed.length} of {doors.length} doors placed on the plan
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((value) => Math.max(1, Number((value - 0.5).toFixed(1))))}
            className="rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40"
            disabled={zoom <= 1}
            aria-label="Zoom out"
          >
            −
          </button>
          <span className="w-10 text-center text-xs tabular-nums">
            {zoom.toFixed(1)}×
          </span>
          <button
            type="button"
            onClick={() => setZoom((value) => Math.min(3, Number((value + 0.5).toFixed(1))))}
            className="rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40"
            disabled={zoom >= 3}
            aria-label="Zoom in"
          >
            +
          </button>
        </div>
      </div>

      <div
        className={cn(
          "rounded-lg border bg-muted/30",
          zoom > 1 && "max-h-[65vh] overflow-auto",
        )}
      >
        <div
          className="relative mx-auto"
          style={{
            aspectRatio: `${planWidth} / ${planHeight}`,
            width: `${zoom * 100}%`,
            maxWidth: `${46 * zoom}rem`,
          }}
        >          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt="ECTS hallway floor plan"
            className="absolute inset-0 size-full object-contain"
            draggable={false}
          />

          {placed.map((door) => {
            const selected = door.code === selectedCode;
            const alert = alertSet.has(door.code);
            const label = labels?.[door.code];

            return (
              <button
                key={door.code}
                type="button"
                onClick={() => onSelect?.(door.code)}
                aria-label={`Select door ${door.code}, ${door.label}${
                  alert ? ", has unsecured reports in range" : ""
                }`}
                aria-pressed={selected}
                className={cn(
                  "absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 font-mono font-semibold transition-all",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                  label ? "size-7 text-[11px]" : "size-3",
                  selected
                    ? "z-20 size-7 border-primary bg-primary text-primary-foreground shadow-lg ring-4 ring-primary/30"
                    : alert
                      ? "z-10 border-destructive bg-destructive text-destructive-foreground hover:scale-110"
                      : cn(
                          "z-10 border-background bg-foreground/60 hover:scale-125 hover:bg-foreground",
                          label && "text-background",
                        ),
                )}
                style={{
                  left: `${(door.markerX as number) * 100}%`,
                  top: `${(door.markerY as number) * 100}%`,
                }}
              >
                {label ? (
                  <span aria-hidden>{alert ? `!${label}` : label}</span>
                ) : null}
                <span className="sr-only">
                  {door.code}
                  {alert ? ", has unsecured reports" : ""}
                </span>
              </button>
            );
          })}

          {selectedCode ? (
            <SelectedChip
              door={placed.find((door) => door.code === selectedCode)}
            />
          ) : null}
        </div>
      </div>

      {unplaced > 0 ? (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <MapPin className="size-3" aria-hidden />
          {unplaced} door{unplaced === 1 ? "" : "s"} still need a plan position
          (door administration, Phase 5).
        </p>
      ) : null}
    </div>
  );
}

function SelectedChip({ door }: { door?: PlanDoor }) {
  if (!door || door.markerX === null || door.markerY === null) return null;

  return (
    <span
      className="pointer-events-none absolute z-30 -translate-y-1/2 translate-x-3 rounded bg-primary px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary-foreground shadow"
      style={{
        left: `${door.markerX * 100}%`,
        top: `${door.markerY * 100}%`,
      }}
    >
      {door.code}
    </span>
  );
}
