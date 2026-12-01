import { getLtirSheetSnapshot, syncLtirSheetSafely } from "@/lib/ltirSheetSync";
import { verifySimExportPassword } from "@/lib/credentials";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  try { return Response.json(await getLtirSheetSnapshot(), { headers }); }
  catch (error) {
    console.error("LTIR snapshot unavailable", error);
    return Response.json({ ok: false, error: "Live LTIR snapshot unavailable." }, { status: 503, headers });
  }
}
export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return Response.json({ ok: false, error: "Invalid request." }, { status: 400, headers }); }
  if (!verifySimExportPassword(String(body?.password || ""))) return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers });
  const result = await syncLtirSheetSafely();
  return Response.json(result, { status: result.ok ? 200 : 503, headers });
}
