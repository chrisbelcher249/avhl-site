import { gridSnapshots } from "@/lib/gridSnapshots";
export const dynamic = "force-dynamic";
import Grid from "./Grid";
import "./grid.css";

export const metadata = { title: "AVHL Grid", description: "Connect nine players to five seasons of AVHL history." };

export default async function Page() {
  return <Grid snapshots={await gridSnapshots()} />;
}
