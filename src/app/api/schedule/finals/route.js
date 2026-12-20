import { getSchedule } from "@/lib/schedule";
import { gameHasResult } from "@/lib/scheduleFormat";

export const dynamic = "force-dynamic";

// One shared check for the whole league. Use the same paired, verified
// score rows as the schedule, never the existence of a replay or a sim run.
export async function GET() {
  const { schedule } = await getSchedule();
  return Response.json(schedule.filter(gameHasResult).map(g => g.id), {
    headers: { "Cache-Control": "public, max-age=0, s-maxage=10, must-revalidate" },
  });
}
