import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/auth";
import { previewCatchUp, rescheduleMissed } from "@/lib/server/schedule";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json(await previewCatchUp(user.id, Date.now()));
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.moves)) {
    return NextResponse.json({ error: "Preview the new dates first." }, { status: 400 });
  }
  const result = await rescheduleMissed(user.id, Date.now(), body.moves);
  if (!result) return NextResponse.json({ error: "The calendar changed. Preview the new dates again." }, { status: 409 });
  return NextResponse.json({ ok: true, ...result });
}
