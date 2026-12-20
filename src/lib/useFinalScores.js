"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { previewAvailable } from "./previewWindow";

export function useFinalScores(games, today, previewId) {
  const router = useRouter();
  const [finals, setFinals] = useState(() => new Set());
  useEffect(() => {
    const watched = new Set(previewId ? [previewId] :
      games.filter(g => previewAvailable(g, today)).map(g => g.id));
    if (!watched.size) return;
    // Only a successful official save in another same-origin tab signals a final.
    const onSave = event => {
      if (event.key !== "avhl:official-final:2026-27") return;
      let id;
      try { id = JSON.parse(event.newValue)?.id; } catch { return; }
      if (!watched.delete(id)) return;
      if (previewId) {
        router.replace("/box-score/" + previewId);
        return;
      }
      setFinals(previous => new Set([...previous, id]));
      router.refresh();
    };
    window.addEventListener("storage", onSave);
    return () => window.removeEventListener("storage", onSave);
  }, [games, today, previewId, router]);
  return finals;
}
