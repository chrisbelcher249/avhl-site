"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFinalScores } from "@/lib/useFinalScores";
import ScheduleGameCard from "@/components/ScheduleGameCard";
import ScheduleArchiveMonth from "@/components/ScheduleArchiveMonth";
import { splitScheduleDateGroups, visibleScheduleDates } from "@/lib/scheduleDateGroups";
import { useLeagueToday } from "@/lib/useLeagueToday";
import { divisionOrder, teams } from "../../data/teams";
import { formatScheduleDate, formatScheduleMonth } from "@/lib/scheduleFormat";

const INITIAL_DATE_COUNT = 14;
const gameKey = (game) => `${game.date}|${game.away}|${game.home}`;

export default function ScheduleExplorer({ schedule, recordsByDate = {}, snsGames = [], todayDate = "" }) {
  const [query, setQuery] = useState("");
  const [teamSlug, setTeamSlug] = useState("");
  const [division, setDivision] = useState("");
  const [conference, setConference] = useState("");
  const [month, setMonth] = useState("");
  const [date, setDate] = useState("");
  const [venue, setVenue] = useState("");
  const [snsOnly, setSnsOnly] = useState(false);
  const [visibleDateCount, setVisibleDateCount] = useState(INITIAL_DATE_COUNT);
  const [pendingScroll, setPendingScroll] = useState("");
  const [expandedPastMonths, setExpandedPastMonths] = useState({});
  const liveTodayDate = useLeagueToday(todayDate);
  const finals = useFinalScores(schedule, liveTodayDate);

  const teamLookup = useMemo(() => Object.fromEntries(teams.map((team) => [team.slug, team])), []);
  const seasonMonths = useMemo(() => [...new Set(schedule.map((game) => game.date.slice(0, 7)))].sort(), [schedule]);
  const snsGameKeys = useMemo(() => new Set(snsGames.map(gameKey)), [snsGames]);
  const currentMonth = liveTodayDate ? liveTodayDate.slice(0, 7) : "";

  const filteredGames = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return schedule.filter((game) => {
      const away = teamLookup[game.away];
      const home = teamLookup[game.home];
      const participants = [away, home];

      if (snsOnly && !snsGameKeys.has(gameKey(game))) return false;
      if (teamSlug && game.away !== teamSlug && game.home !== teamSlug) return false;
      if (division && !participants.some((team) => team.division === division)) return false;
      if (conference && !participants.some((team) => team.conference === conference)) return false;
      if (month && !game.date.startsWith(month)) return false;
      if (date && game.date !== date) return false;
      if (venue === "home" && teamSlug && game.home !== teamSlug) return false;
      if (venue === "away" && teamSlug && game.away !== teamSlug) return false;
      if (normalizedQuery) {
        const searchable = participants.flatMap((team) => [team.name, team.city, team.nickname, team.abbreviation]).join(" ").toLowerCase();
        if (!searchable.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [conference, date, division, month, query, schedule, snsGameKeys, snsOnly, teamLookup, teamSlug, venue]);

  const groupedGames = useMemo(() => {
    const groups = [];
    for (const game of filteredGames) {
      const last = groups[groups.length - 1];
      if (!last || last.date !== game.date) groups.push({ date: game.date, games: [game] });
      else last.games.push(game);
    }
    return groups;
  }, [filteredGames]);

  const { archiveSections, currentAndFutureGroups } = useMemo(
    () => splitScheduleDateGroups(groupedGames, liveTodayDate),
    [groupedGames, liveTodayDate]
  );

  // Each month stays available in full, without the former 14-date cutoff.
  // On the default view, today's date is the first expanded schedule date.
  const displayMonth = date?.slice(0, 7) || month || currentMonth;
  const effectiveVisibleDateCount = visibleScheduleDates(
    currentAndFutureGroups, displayMonth, visibleDateCount, INITIAL_DATE_COUNT
  );
  const visibleGroups = currentAndFutureGroups.slice(0, effectiveVisibleDateCount);
  const selectedTeam = teamSlug ? teamLookup[teamSlug] : null;

  const clearFilterState = useCallback(() => {
    setQuery("");
    setTeamSlug("");
    setDivision("");
    setConference("");
    setMonth("");
    setDate("");
    setVenue("");
  }, []);

  function resetFilters() {
    clearFilterState();
    setSnsOnly(false);
    setVisibleDateCount(INITIAL_DATE_COUNT);
    setExpandedPastMonths({});
  }

  function togglePastMonth(monthKey) {
    setExpandedPastMonths((current) => ({ ...current, [monthKey]: !current[monthKey] }));
  }

  useEffect(() => {
    const requestedMonth = date ? date.slice(0, 7) : month;
    if (!requestedMonth || !liveTodayDate) return;
    // Explicitly requesting an archived month or date must reveal its games.
    const archived = archiveSections.some((section) => section.monthKey === requestedMonth);
    if (archived) setExpandedPastMonths((current) => ({ ...current, [requestedMonth]: true }));
  }, [archiveSections, date, liveTodayDate, month]);

  useEffect(() => {
    function showSnsGames() {
      clearFilterState();
      setSnsOnly(true);
      setVisibleDateCount(INITIAL_DATE_COUNT);
      // Older SNS results may be in an archive, so expand the history
      // rather than hiding the requested matchups behind month dropdowns.
      setExpandedPastMonths(Object.fromEntries(seasonMonths.map((key) => [key, true])));
      setPendingScroll("schedule-results");
    }

    window.addEventListener("avhl:schedule:sns", showSnsGames);
    return () => window.removeEventListener("avhl:schedule:sns", showSnsGames);
  }, [clearFilterState, seasonMonths]);

  useEffect(() => {
    if (!pendingScroll) return;
    const target = document.getElementById(pendingScroll);
    if (!target) return;
    const frame = window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setPendingScroll("");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expandedPastMonths, pendingScroll, visibleGroups]);

  const selectClass = "w-full rounded-2xl border border-[#000B36]/12 bg-white px-4 py-3 text-sm font-bold text-[#000B36] outline-none transition focus:border-[#18BDFC] focus:ring-4 focus:ring-[#18BDFC]/15";

  function renderDateGroup(group) {
    return (
      <section key={group.date} id={group.date} className="scroll-mt-28">
        <div className="mb-4 flex items-end justify-between gap-4 border-b border-[#000B36]/10 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-[10px] font-black uppercase tracking-[0.17em] text-[#000B36]/35">Day {group.games[0].day}</p>
              {group.date === liveTodayDate ? <span className="rounded-full bg-[#A90117] px-2 py-0.5 text-[8px] font-black uppercase tracking-[0.14em] text-white">Today</span> : null}
            </div>
            <h3 className="mt-1 text-2xl font-black md:text-3xl">{formatScheduleDate(group.date)}</h3>
          </div>
          <span className="text-xs font-black uppercase tracking-wide text-[#000B36]/32">{group.games.length} game{group.games.length === 1 ? "" : "s"}</span>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {group.games.map((game) => <ScheduleGameCard todayDate={finals.has(game.id) ? "" : liveTodayDate} key={game.id} game={game} recordsBySlug={recordsByDate[group.date] || {}} focusTeamSlug={teamSlug || null} />)}
        </div>
      </section>
    );
  }

  return (
    <div>
      <section className="rounded-[2rem] border border-[#000B36]/10 bg-white p-5 shadow-[0_12px_40px_rgba(0,11,54,0.06)] md:p-7">
        {snsOnly ? (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-[#000B36] px-4 py-3 text-white">
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.17em] text-cyan-200">Schedule filter</p>
              <p className="mt-0.5 text-sm font-black">Saturday Night Showdowns only</p>
            </div>
            <button type="button" onClick={() => setSnsOnly(false)} className="rounded-full border border-white/20 px-3 py-1.5 text-[10px] font-black uppercase tracking-wide transition hover:bg-white hover:text-[#000B36]">Show all</button>
          </div>
        ) : null}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="xl:col-span-2">
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Search matchups</span>
            <input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleDateCount(INITIAL_DATE_COUNT); }} placeholder="Team, city, nickname, or abbreviation…" className={selectClass} />
          </label>
          <label>
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Team</span>
            <select value={teamSlug} onChange={(event) => { setTeamSlug(event.target.value); setVenue(""); setVisibleDateCount(INITIAL_DATE_COUNT); }} className={selectClass}>
              <option value="">All 40 teams</option>
              {[...teams].sort((a, b) => a.name.localeCompare(b.name)).map((team) => <option key={team.slug} value={team.slug}>{team.name}</option>)}
            </select>
          </label>
          <label>
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Division</span>
            <select value={division} onChange={(event) => { setDivision(event.target.value); setVisibleDateCount(INITIAL_DATE_COUNT); }} className={selectClass}>
              <option value="">All divisions</option>
              {divisionOrder.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Conference</span>
            <select value={conference} onChange={(event) => { setConference(event.target.value); setVisibleDateCount(INITIAL_DATE_COUNT); }} className={selectClass}>
              <option value="">Both conferences</option>
              <option value="Western">Western Conference</option>
              <option value="Eastern">Eastern Conference</option>
            </select>
          </label>
          <label>
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Month</span>
            <select value={month} onChange={(event) => { setMonth(event.target.value); setVisibleDateCount(INITIAL_DATE_COUNT); }} className={selectClass}>
              <option value="">Entire season</option>
              {seasonMonths.map((value) => <option key={value} value={value}>{formatScheduleMonth(value)}</option>)}
            </select>
          </label>
          <label>
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Exact date</span>
            <input type="date" min="2026-09-20" max="2027-04-12" value={date} onChange={(event) => { setDate(event.target.value); setVisibleDateCount(INITIAL_DATE_COUNT); }} className={selectClass} />
          </label>
          <label>
            <span className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[#000B36]/42">Venue for selected team</span>
            <select value={venue} disabled={!teamSlug} onChange={(event) => { setVenue(event.target.value); setVisibleDateCount(INITIAL_DATE_COUNT); }} className={`${selectClass} disabled:cursor-not-allowed disabled:bg-[#F1F4F8] disabled:text-[#000B36]/30`}>
              <option value="">Home and away</option>
              <option value="home">Home only</option>
              <option value="away">Away only</option>
            </select>
          </label>
          <div className="flex items-end gap-2">
            <button onClick={resetFilters} className="flex-1 rounded-2xl border border-[#000B36]/12 px-4 py-3 text-sm font-black transition hover:border-[#A90117] hover:text-[#A90117]">Clear filters</button>
            {selectedTeam ? <Link href={`/schedule/${selectedTeam.slug}`} className="flex-1 rounded-2xl bg-[#000B36] px-4 py-3 text-center text-sm font-black text-white transition hover:bg-[#00145C]">Team page</Link> : null}
          </div>
        </div>
      </section>

      <div id="schedule-results" className="mt-7 flex scroll-mt-28 flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-[#A90117]">{snsOnly ? "Saturday Night Showdowns" : "Schedule results"}</p>
          <h2 className="mt-1 text-3xl font-black">{filteredGames.length.toLocaleString()} game{filteredGames.length === 1 ? "" : "s"}</h2>
        </div>
        <p className="text-sm font-bold text-[#000B36]/42">{groupedGames.length} date{groupedGames.length === 1 ? "" : "s"}</p>
      </div>

      <div className="mt-7 space-y-10">
        {archiveSections.map((section) => (
          <ScheduleArchiveMonth
            key={section.monthKey}
            section={section}
            currentMonth={currentMonth}
            expanded={Boolean(expandedPastMonths[section.monthKey])}
            onToggle={togglePastMonth}
            renderDateGroup={renderDateGroup}
          />
        ))}

        {visibleGroups.map(renderDateGroup)}
      </div>

      {effectiveVisibleDateCount < currentAndFutureGroups.length ? (
        <div className="mt-10 text-center">
          <button onClick={() => setVisibleDateCount((count) => Math.max(count, effectiveVisibleDateCount) + 14)} className="rounded-full bg-[#000B36] px-7 py-3.5 text-sm font-black uppercase tracking-wide text-white transition hover:bg-[#00145C]">Load more dates</button>
        </div>
      ) : null}

      {filteredGames.length === 0 ? (
        <div className="mt-10 rounded-3xl border border-dashed border-[#000B36]/20 bg-white p-10 text-center">
          <p className="text-2xl font-black">No games match those filters.</p>
          <button onClick={resetFilters} className="mt-3 text-sm font-black text-[#A90117]">Clear all filters</button>
        </div>
      ) : null}
    </div>
  );
}
