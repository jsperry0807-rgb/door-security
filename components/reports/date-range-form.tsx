import Link from "next/link";
import { CalendarDays } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DATE_PRESETS, type DateRange } from "@/lib/reports";
import { addDays } from "@/lib/reports";

/**
 * Presets are links, custom dates are a GET form: the report is fully
 * addressable, shareable, and survives a reload.
 *
 * The current preset (relative to `range.today`) is highlighted, and the
 * resolved from/to/days summary is shown inline. The custom form submits
 * `from`/`to` query params to `basePath`; the server parses, clamps, and
 * validates them, so this component does no date math beyond building preset
 * hrefs.
 *
 * **Props:**
 * - `range` — Resolved range to display and pre-fill.
 * - `basePath` — Report route the presets and form submit to.
 */
export function DateRangeForm({
  range,
  basePath,
}: {
  range: DateRange;
  basePath: string;
}) {
  const today = range.today;

  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <CalendarDays className="size-4" aria-hidden />
          Date range
        </span>
        {DATE_PRESETS.map((days) => {
          const from = addDays(today, -(days - 1));
          const active = range.from === from && range.to === today;
          return (
            <Button
              key={days}
              asChild
              size="sm"
              variant={active ? "default" : "outline"}
            >
              <Link href={`${basePath}?from=${from}&to=${today}`}>
                {days} days
              </Link>
            </Button>
          );
        })}
        <span className="text-xs text-muted-foreground">
          {range.from} → {range.to} ({range.days} day{range.days === 1 ? "" : "s"},
          inclusive)
        </span>
      </div>

      <form action={basePath} method="get" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="from" className="text-xs">
            Start
          </Label>
          <Input
            id="from"
            name="from"
            type="date"
            defaultValue={range.from}
            className="w-40"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="to" className="text-xs">
            End
          </Label>
          <Input
            id="to"
            name="to"
            type="date"
            defaultValue={range.to}
            className="w-40"
          />
        </div>
        <Button type="submit" size="sm">
          Apply
        </Button>
        <p className="text-xs text-muted-foreground">
          Dates are interpreted in the school timezone; both ends are included.
        </p>
      </form>
    </div>
  );
}
