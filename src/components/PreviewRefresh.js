"use client";

import { useFinalScores } from "@/lib/useFinalScores";

export default function PreviewRefresh({ gameId }) {
  useFinalScores(null, null, gameId);
  return null;
}
