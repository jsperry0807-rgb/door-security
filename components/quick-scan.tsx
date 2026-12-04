"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2, ScanLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Extracts a door code from a scanned QR payload.
 *
 * Labels are printed as `<origin>/inspect?door=CODE`, so the payload is normally
 * an absolute URL. Relative targets (`/inspect?door=CODE`) and bare codes typed
 * by hand are accepted too; anything else that looks like a URL is rejected so
 * scanning an unrelated code cannot send the user somewhere unexpected.
 *
 * @param raw Decoded QR text, or text entered into the manual field.
 * @returns The door code, or `null` when the payload is not a door label.
 */
export function doorCodeFromScan(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith("/") ||
    value.startsWith("?");

  if (looksLikeUrl) {
    try {
      const url = new URL(value, window.location.origin);
      return url.searchParams.get("door")?.trim() || null;
    } catch {
      return null;
    }
  }

  return value;
}

/**
 * Turns a `getUserMedia` rejection into copy a staff member can act on.
 *
 * @param error Error thrown while requesting or starting the camera.
 * @returns A short message that ends with the manual-entry fallback.
 */
function cameraErrorMessage(error: unknown): string {
  const fallback = "Enter the door code instead.";
  if (!(error instanceof DOMException)) {
    return `The camera could not be started. ${fallback}`;
  }

  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return `Camera access was blocked. Allow camera access for this site, or ${fallback.toLowerCase()}`;
    case "NotFoundError":
    case "OverconstrainedError":
      return `No camera was found on this device. ${fallback}`;
    case "NotReadableError":
      return `The camera is in use by another app. Close it, or ${fallback.toLowerCase()}`;
    default:
      return `The camera could not be started. ${fallback}`;
  }
}

/**
 * Raised scan action that opens the door QR reader.
 *
 * Lives in the mobile tab bar as a raised circular button. Opening it starts the
 * rear camera and decodes frames with `jsQR` (imported on demand, so visitors
 * who never scan do not download the decoder). A successful read closes the
 * sheet and navigates to `/inspect?door=CODE`, reusing the same flow as a QR
 * label scanned by the phone's native camera app.
 *
 * Camera access is never required: every failure mode — unsupported browser,
 * insecure origin, denied permission, missing camera — falls back to a manual
 * door-code field, and that field is always available as a shortcut.
 */
export function QuickScanButton() {
  const [open, setOpen] = React.useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Quick scan a door QR code"
        aria-haspopup="dialog"
        className="group absolute inset-x-0 -top-6 flex flex-col items-center gap-1 rounded-lg text-[11px] font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="grid size-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/25 ring-4 ring-background transition-transform group-hover:scale-105 group-active:scale-95">
          <ScanLine className="size-5" aria-hidden />
        </span>
        Scan
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          {open ? <ScanSheet onOpenChange={setOpen} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Body of the scan sheet: live camera preview plus manual fallback.
 *
 * Owns the `MediaStream` lifecycle so closing the dialog always releases the
 * camera. Frames are downscaled before decoding to keep the scan loop cheap on
 * phones; a detected payload that is not a door label shows an inline hint and
 * keeps scanning.
 *
 * **Props:**
 * - `onOpenChange` — Dialog setter; called with `false` before navigating.
 */
function ScanSheet({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = React.useState<"starting" | "scanning" | "manual">(
    "starting",
  );
  const [message, setMessage] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");

  const openDoor = React.useCallback(
    (doorCode: string) => {
      onOpenChange(false);
      router.push(`/inspect?door=${encodeURIComponent(doorCode)}`);
    },
    [onOpenChange, router],
  );

  React.useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let stream: MediaStream | null = null;

    const stopStream = () => {
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const fallBackToManual = (reason: string) => {
      setPhase("manual");
      setMessage(reason);
    };

    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        fallBackToManual(
          "This browser cannot open the camera. Enter the door code instead.",
        );
        return;
      }

      if (!window.isSecureContext) {
        fallBackToManual(
          "Camera scanning needs an https connection. Enter the door code instead.",
        );
        return;
      }

      // Load the decoder only when someone actually opens the scanner.
      let decodeQr: typeof import("jsqr").default;
      try {
        ({ default: decodeQr } = await import("jsqr"));
      } catch {
        fallBackToManual("The scanner could not load. Enter the door code instead.");
        return;
      }

      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }

        stream = media;
        const video = videoRef.current;
        if (!video) {
          stopStream();
          return;
        }

        video.srcObject = media;
        await video.play();
        if (cancelled) return;

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });

        const tick = () => {
          if (cancelled) return;

          try {
            const frame = videoRef.current;
            if (context && frame && frame.readyState >= 2 && frame.videoWidth > 0) {
              // Cap the long edge: phones can hand back 4K frames, and a smaller
              // canvas decodes faster without losing a close-up label.
              const scale = Math.min(
                1,
                640 / Math.max(frame.videoWidth, frame.videoHeight),
              );
              const width = Math.max(1, Math.round(frame.videoWidth * scale));
              const height = Math.max(1, Math.round(frame.videoHeight * scale));

              if (canvas.width !== width) canvas.width = width;
              if (canvas.height !== height) canvas.height = height;

              context.drawImage(frame, 0, 0, width, height);
              const { data } = context.getImageData(0, 0, width, height);
              const hit = decodeQr(data, width, height);

              if (hit) {
                const doorCode = doorCodeFromScan(hit.data);
                if (doorCode) {
                  openDoor(doorCode);
                  return;
                }
                setMessage(
                  "That QR code is not a door label. Keep the door label inside the frame.",
                );
              }
            }
          } catch {
            // A frame that cannot be read is not fatal — try the next one.
          }

          timer = window.setTimeout(tick, 200);
        };

        setPhase("scanning");
        setMessage(null);
        tick();
      } catch (error) {
        if (cancelled) return;
        stopStream();
        fallBackToManual(cameraErrorMessage(error));
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopStream();
    };
  }, [openDoor]);

  const handleManualSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = code.trim();
    if (value) openDoor(value);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Scan a door QR code</DialogTitle>
        <DialogDescription>
          Point the camera at the label on the door. The inspection opens with
          that door already selected.
        </DialogDescription>
      </DialogHeader>

      {phase === "manual" ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground"
        >
          <Camera className="size-4 shrink-0" aria-hidden />
          <span>{message}</span>
        </div>
      ) : (
        <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-black">
          <video
            ref={videoRef}
            className="size-full object-cover"
            muted
            playsInline
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-0 grid place-items-center"
            aria-hidden
          >
            <div className="size-3/5 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
          {phase === "starting" ? (
            <div className="absolute inset-0 grid place-items-center bg-black/40 text-white">
              <Loader2 className="size-6 animate-spin" aria-hidden />
              <span className="sr-only">Starting camera…</span>
            </div>
          ) : null}
        </div>
      )}

      {phase !== "manual" && message ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}

      <form className="flex flex-col gap-2" onSubmit={handleManualSubmit}>
        <Label htmlFor="quick-scan-door-code">Door code</Label>
        <div className="flex gap-2">
          <Input
            id="quick-scan-door-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="e.g. D114"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="go"
          />
          <Button type="submit" disabled={!code.trim()}>
            Open
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          No camera? Type the code printed under the QR label.
        </p>
      </form>
    </>
  );
}
