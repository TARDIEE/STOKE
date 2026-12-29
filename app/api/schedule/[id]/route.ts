import { NextResponse } from "next/server";
import { q1, run } from "@/lib/server/db";
import { currentUser } from "@/lib/server/auth";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (body?.status !== "done" && body?.status !== "open") {
    return NextResponse.json({ error: "Invalid task status." }, { status: 400 });
  }
  const done = body.status === "done";
  const row = await q1("SELECT id FROM schedule WHERE user_id = ? AND id = ?", user.id, id);
  if (!row) return NextResponse.json({ error: "Task no longer exists." }, { status: 404 });
  await run(
    "UPDATE schedule SET status = ?, completed_at = ? WHERE user_id = ? AND id = ?",
    done ? "done" : "open",
    done ? Date.now() : null,
    user.id,
    id
  );
  return NextResponse.json({ ok: true });
}
