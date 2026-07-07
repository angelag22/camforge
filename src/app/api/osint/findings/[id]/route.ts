import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATES = ["discovered", "reported", "acknowledged", "remediated", "disclosed"];

// POST /api/osint/findings/:id  { disclosure_state, owner_contact? }
// Advances a finding through the coordinated-disclosure state machine and audits
// the transition (owner/vendor-first, CERT escalation, ~45-day embargo — the
// human workflow lives outside the code; this records its state).
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "finding not found" }, { status: 404 });
  let body: { disclosure_state?: string; owner_contact?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  if (!body.disclosure_state || !STATES.includes(body.disclosure_state)) {
    return NextResponse.json(
      { error: `disclosure_state must be one of ${STATES.join(", ")}` },
      { status: 400 },
    );
  }

  const rows = await sql`
    update exposure_findings
    set disclosure_state = ${body.disclosure_state},
        owner_contact = coalesce(${body.owner_contact ?? null}, owner_contact)
    where id = ${id}
    returning id, disclosure_state, owner_contact
  `;
  if (!rows.length) {
    return NextResponse.json({ error: "finding not found" }, { status: 404 });
  }
  await sql`
    insert into audit_log (action, subject, detail)
    values ('osint.disclose', ${id}, ${sql.json({ state: body.disclosure_state })})
  `;
  return NextResponse.json(rows[0]);
}
