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
    const pending = new Set(watched);
    let stopped = false, busy = false;
    const accept = ids => {
      if (stopped || !Array.isArray(ids)) return;
      const changes = ids.filter(id => pending.delete(id));
      if (!changes.length) return;
      if (previewId) {
        router.replace("/box-score/" + previewId);
        return;
      }
      setFinals(previous => new Set([...previous, ...changes]));
      router.refresh();
    };
    async function check() {
      if (busy || document.hidden || !pending.size) return;
      busy = true;
      try {
        const response = await fetch("/api/schedule/finals", { cache: "no-store" });
        if (response.ok) accept(await response.json());
      } catch { /* Retry on the next check. */ }
      finally { busy = false; }
    }
    const onSave = event => {
      if (event.key !== "avhl:official-final:2026-27") return;
      try { accept([JSON.parse(event.newValue).id]); } catch { /* Invalid notification. */ }
    };
    window.addEventListener("storage", onSave);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    const timer = setInterval(check, 10000);
    check();
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("storage", onSave);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [games, today, previewId, router]);
  return finals;
}
