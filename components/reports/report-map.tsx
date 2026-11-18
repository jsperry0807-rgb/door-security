"use client";

import { useRouter } from "next/navigation";

import { FloorPlan, type PlanDoor } from "@/components/floorplan/floor-plan";

type ReportMapProps = {
  imageSrc: string;
  planWidth: number;
  planHeight: number;
  doors: Array<PlanDoor & { id: string; unsecured: number }>;
  /** Defaults to the real door detail page; the demo overrides it. */
  hrefFor?: (doorId: string) => string;
};

/**
 * Numbers are unsecured reports inside the selected range, not an all-time
 * total — the date filter is the first thing a viewer should disbelieve.
 */
export function ReportMap({
  imageSrc,
  planWidth,
  planHeight,
  doors,
  hrefFor,
}: ReportMapProps) {
  const router = useRouter();

  const labels: Record<string, string> = {};
  const alertCodes: string[] = [];
  const byCode = new Map(doors.map((door) => [door.code, door]));

  for (const door of doors) {
    if (door.unsecured > 0) {
      labels[door.code] = String(door.unsecured);
      alertCodes.push(door.code);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <FloorPlan
        imageSrc={imageSrc}
        planWidth={planWidth}
        planHeight={planHeight}
        doors={doors}
        selectedCode={null}
        labels={labels}
        alertCodes={alertCodes}
        onSelect={(code) => {
          const door = byCode.get(code);
          if (door) router.push(hrefFor ? hrefFor(door.id) : `/reports/doors/${door.id}`);
        }}
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="grid size-4 place-items-center rounded-full bg-destructive text-[9px] font-bold text-white">
            !
          </span>
          unsecured reports in range (number = count)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-foreground/50" aria-hidden />
          no unsecured reports in range
        </span>
      </div>
    </div>
  );
}
