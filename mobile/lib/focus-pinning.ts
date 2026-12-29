const MAX_FOCUS_MS = 4 * 60 * 60 * 1000;

export type FocusPinMessage = {
  type: "stoke.focus.pin" | "stoke.focus.unpin";
  deadline: number;
};

export function readFocusPinMessage(
  raw: string,
  senderUrl: string,
  documentUrl: string,
  appUrl: string,
  now: number,
): FocusPinMessage | null {
  if (raw.length > 180 || !senderUrl || !documentUrl) return null;
  try {
    const app = new URL(appUrl);
    if (app.protocol !== "https:" && app.protocol !== "http:") return null;
    // Only accept messages while the configured STOKE site is the active document.
    if (new URL(senderUrl).origin !== app.origin || new URL(documentUrl).origin !== app.origin) return null;
    const candidate: unknown = JSON.parse(raw);
    if (!candidate || typeof candidate !== "object") return null;
    const { type, deadline } = candidate as { type?: unknown; deadline?: unknown };
    if (type !== "stoke.focus.pin" && type !== "stoke.focus.unpin") return null;
    if (typeof deadline !== "number" || !Number.isSafeInteger(deadline) || deadline <= 0) return null;
    if (deadline > now + MAX_FOCUS_MS || (type === "stoke.focus.pin" && deadline <= now)) return null;
    return { type, deadline };
  } catch { return null; }
}
