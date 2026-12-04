"use client";

import * as React from "react";
import { Crosshair, X } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Click-to-place marker editor. Stores normalized 0..1 coordinates in hidden
 * inputs, which is the same space `doors.marker_x/marker_y` uses.
 *
 * The form that wraps this component submits the two hidden fields
 * (`markerX`/`markerY`), so no client-side JS is needed to persist a position.
 * Coordinates are clamped to 0..1 and rounded to four decimals; the same
 * discrete zoom control as `FloorPlan` makes precise placement easier.
 * Clearing the point empties the inputs, which the server treats as unplaced.
 *
 * **Props:**
 * - `imageSrc` — URL of the scanned hallway plan.
 * - `planWidth` — Intrinsic plan width, used for the aspect ratio.
 * - `planHeight` — Intrinsic plan height, used for the aspect ratio.
 * - `initialX` — Existing normalized x, or `null` when unplaced.
 * - `initialY` — Existing normalized y, or `null` when unplaced.
 */
export function PlacementEditor({
  imageSrc,
  planWidth,
  planHeight,
  initialX,
  initialY,
}: {
  imageSrc: string;
  planWidth: number;
  planHeight: number;
  initialX: number | null;
  initialY: number | null;
}) {
  const [point, setPoint] = React.useState<{ x: number; y: number } | null>(
    initialX !== null && initialY !== null ? { x: initialX, y: initialY } : null,
  );
  const [zoom, setZoom] = React.useState(1);

  const surfaceRef = React.useRef<HTMLDivElement>(null);

  function place(event: React.MouseEvent<HTMLDivElement>) {
    const bounds = surfaceRef.current?.getBoundingClientRect();
    if (!bounds) return;

    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;

    setPoint({
      x: Math.min(1, Math.max(0, Math.round(x * 10_000) / 10_000)),
      y: Math.min(1, Math.max(0, Math.round(y * 10_000) / 10_000)),
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <input
        type="hidden"
        name="markerX"
        value={point ? point.x.toFixed(4) : ""}
      />
      <input
        type="hidden"
        name="markerY"
        value={point ? point.y.toFixed(4) : ""}
      />

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Crosshair className="size-3" aria-hidden />
          Click the plan to place the door.
        </span>
        <span className="font-mono">
          {point ? `${point.x.toFixed(3)}, ${point.y.toFixed(3)}` : "not placed"}
        </span>
        {point ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setPoint(null)}
          >
            <X className="size-3" aria-hidden />
            Clear
          </Button>
        ) : null}
        <span className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setZoom((value) => Math.max(1, value - 0.5))}
            disabled={zoom <= 1}
          >
            −
          </Button>
          <span className="w-9 text-center tabular-nums">{zoom.toFixed(1)}×</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setZoom((value) => Math.min(3, value + 0.5))}
            disabled={zoom >= 3}
          >
            +
          </Button>
        </span>
      </div>

      <div className="max-h-[55vh] overflow-auto rounded-lg border bg-muted/30">
        <div
          ref={surfaceRef}
          onClick={place}
          className="relative mx-auto cursor-crosshair"
          style={{
            aspectRatio: `${planWidth} / ${planHeight}`,
            width: `${zoom * 100}%`,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt="ECTS hallway floor plan"
            className="absolute inset-0 size-full object-contain"
            draggable={false}
          />
          {point ? (
            <span
              aria-hidden
              className="pointer-events-none absolute z-10 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-primary shadow ring-4 ring-primary/30"
              style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
