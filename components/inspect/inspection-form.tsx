"use client";

import * as React from "react";
import {

  Check,
  CheckCircle2,
  DoorOpen,
  Loader2,
  ShieldAlert,
  WifiOff,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FloorPlan, type PlanDoor } from "@/components/floorplan/floor-plan";
import { submitInspection, type SubmitState } from "@/app/inspect/actions";

export type FormDoor = PlanDoor & { room: string | null };

type InspectionFormProps = {
  doors: FormDoor[];
  initialDoorCode: string | null;
  submissionId: string;
  plan: { imageSrc: string; width: number; height: number };
  doorError?: string;
  /** Defaults to the real submission action; the demo passes its own. */
  action?: (state: SubmitState, formData: FormData) => Promise<SubmitState>;
};

const subscribeOnline = (callback: () => void) => {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
};

const getOnlineSnapshot = () => window.navigator.onLine;
const getServerSnapshot = () => true;

export function InspectionForm({
  doors,
  initialDoorCode,
  submissionId,
  plan,
  doorError,
  action,
}: InspectionFormProps) {
  // Only an explicit user choice is stored; the effective door is derived, so a
  // failed submit can fall back to the door the server echoed without an effect.
  const [chosenCode, setChosenCode] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<"" | "secured" | "not_secured">("");
  const [localError, setLocalError] = React.useState<string | null>(null);
  const online = React.useSyncExternalStore(
    subscribeOnline,
    getOnlineSnapshot,
    getServerSnapshot,
  );

  const [state, formAction, isPending] = React.useActionState<
    SubmitState,
    FormData
  >(action ?? submitInspection, null);

  const selectedCode = chosenCode ?? state?.doorCode ?? initialDoorCode;
  const selectedDoor = doors.find((door) => door.code === selectedCode) ?? null;
  const error = doorError ?? localError ?? state?.error ?? null;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (!selectedCode) {
      event.preventDefault();
      setLocalError("Choose the door you are reporting on.");
      return;
    }
    if (!status) {
      event.preventDefault();
      setLocalError("Choose Secured or Not Secured. There is no default.");
      return;
    }
    setLocalError(null);
  }

  function chooseDoor(code: string) {
    setChosenCode(code);
    setLocalError(null);
  }

  return (
    <div className="flex flex-col gap-4">
      {!online ? (
        <Alert role="status">
          <WifiOff className="size-4" aria-hidden />
          <AlertTitle>You appear to be offline</AlertTitle>
          <AlertDescription>
            Submissions need a connection. Your choice is kept here — submit
            again once you are back online.
          </AlertDescription>
        </Alert>
      ) : null}

      {error ? (
        <Alert variant="destructive" role="alert">
          <ShieldAlert className="size-4" aria-hidden />
          <AlertTitle>Not submitted</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <form
        action={formAction}
        onSubmit={handleSubmit}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="doorCode" value={selectedCode ?? ""} />
        <input type="hidden" name="submissionId" value={submissionId} />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <StepChip index={1} done={Boolean(selectedDoor)} />
              Door
            </CardTitle>
            <CardDescription>
              Preselected from the QR code. You can pick a different door if the
              code does not match.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Label htmlFor="door-select">Door</Label>
            <Select value={selectedCode ?? undefined} onValueChange={chooseDoor}>
              <SelectTrigger id="door-select" className="w-full">
                <SelectValue placeholder="Select a door" />
              </SelectTrigger>
              <SelectContent>
                {doors.map((door) => (
                  <SelectItem key={door.code} value={door.code}>
                    <span className="font-mono">{door.code}</span>
                    <span className="text-muted-foreground">
                      {door.room && door.room !== door.code ? ` · ${door.room}` : ""}
                      {" · "}
                      {door.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {selectedDoor ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-secondary/50 px-3 py-2 text-sm">
                <DoorOpen className="size-4 text-primary" aria-hidden />
                <span>
                  Reporting on{" "}
                  <span className="font-mono font-semibold">
                    {selectedDoor.code}
                  </span>
                  {selectedDoor.room && selectedDoor.room !== selectedDoor.code
                    ? ` (${selectedDoor.room})`
                    : ""}
                </span>
                <span className="text-muted-foreground">{selectedDoor.label}</span>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No door selected yet.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <StepChip index={2} done={status !== ""} />
              Status
            </CardTitle>
            <CardDescription>
              Exactly one choice is required. Nothing is preselected.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Door security status</legend>

              <StatusOption
                value="secured"
                checked={status === "secured"}
                onSelect={setStatus}
                title="Secured"
                description="The door is closed and locked as expected."
              />
              <StatusOption
                value="not_secured"
                checked={status === "not_secured"}
                onSelect={setStatus}
                title="Not Secured"
                description="The door is open, unlocked, propped, or otherwise not secure."
              />
            </fieldset>
          </CardContent>
        </Card>

        <div className="rounded-xl border bg-card p-3 shadow-sm">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <StepChip index={3} done={Boolean(status && selectedDoor)} />
              <span>
                {selectedDoor ? (
                  <>
                    <span className="font-mono font-medium text-foreground">
                      {selectedDoor.code}
                    </span>
                    {" · "}
                    {status === "secured"
                      ? "Secured"
                      : status === "not_secured"
                        ? "Not Secured"
                        : "no status chosen"}
                  </>
                ) : (
                  "Choose a door first"
                )}
              </span>
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={isPending || !online}
              className="w-full"
            >
              {isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Recording…
                </>
              ) : (
                "Submit inspection"
              )}
            </Button>
            <p className="text-center text-[11px] text-muted-foreground">
              The time is recorded by the server when your submission arrives.
            </p>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Floor plan
            </CardTitle>
            <CardDescription>
              Context only — the selected door is highlighted. Submit above when
              you are ready.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FloorPlan
              imageSrc={plan.imageSrc}
              planWidth={plan.width}
              planHeight={plan.height}
              doors={doors}
              selectedCode={selectedCode}
              onSelect={chooseDoor}
            />
          </CardContent>
        </Card>
      </form>
    </div>
  );
}

/** Numbered step marker: filled when the step is complete. */
function StepChip({ index, done }: { index: number; done: boolean }) {
  return (
    <span
      aria-hidden
      className={[
        "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
        done
          ? "bg-primary text-primary-foreground"
          : "border border-border bg-muted text-muted-foreground",
      ].join(" ")}
    >
      {done ? <Check className="size-3" /> : index}
    </span>
  );
}

function StatusOption({
  value,
  checked,
  onSelect,
  title,
  description,
}: {
  value: "secured" | "not_secured";
  checked: boolean;
  onSelect: (value: "secured" | "not_secured") => void;
  title: string;
  description: string;
}) {
  const secured = value === "secured";

  return (
    <label
      className={[
        "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
        checked
          ? secured
            ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30"
            : "border-destructive bg-destructive/5"
          : "hover:bg-muted/50",
      ].join(" ")}
    >
      <input
        type="radio"
        name="status"
        value={value}
        checked={checked}
        onChange={() => {
          onSelect(value);
        }}
        className="mt-1 size-4 accent-current"
      />
      <span className="flex flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium">
          {secured ? (
            <CheckCircle2
              className="size-4 text-emerald-600"
              aria-hidden
            />
          ) : (
            <ShieldAlert className="size-4 text-destructive" aria-hidden />
          )}
          {title}
        </span>
        <span className="text-sm text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}
