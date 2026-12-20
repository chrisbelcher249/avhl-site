"use client";

import { useFinalScores } from "@/lib/useFinalScores";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function PreviewRefresh({ gameId }) {
  useFinalScores(null, null, gameId);
  const router = useRouter();
  useEffect(() => {
    const refresh = () => { if (!document.hidden) router.refresh(); };
    const timer = setInterval(refresh, 120000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}
