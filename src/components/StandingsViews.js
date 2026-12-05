"use client";

import { Fragment, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { LEAGUE_STANDINGS_COLUMNS, sortLeagueStandings } from "@/lib/leagueStandingsSort";

const VIEW_OPTIONS = [
  ["league", "League"],
  ["conference", "Conference"],
  ["division", "Division"],
  ["wildcard", "Wild Card"],
  ["bracket", "Live Bracket"],
];

const DIVISION_META = {
  Pacific: { code: "PCF", label: "Pacific" },
  Central: { code: "CEN", label: "Central" },
  Atlantic: { code: "ATL", label: "Atlantic" },
  Metropolitan: { code: "MET", label: "Metropolitan" },
};

function pct(value) {
  return Number(value || 0).toFixed(3);
}

function perGame(value) {
  return Number(value || 0).toFixed(2);
}

function TeamCell({ record, compact = false, wrapName = false }) {
  return (
    <Link href={`/teams/${record.team.slug}`} className="flex min-w-0 items-center gap-2.5 font-black transition hover:text-[#A90117]">
      <span className={`flex shrink-0 items-center justify-center rounded-xl bg-[#F1F4F8] p-1 ${compact ? "h-7 w-7" : "h-9 w-9"}`}>
        <Image src={record.team.assets.logo} alt="" width={36} height={36} className="h-full w-full object-contain" />
      </span>
      <span className="min-w-0">
        <span className={`block ${wrapName ? "break-words whitespace-normal" : "truncate"} ${compact ? "text-[12px]" : "text-sm"}`}>{record.team.name}</span>
        {!compact ? <span className="mt-0.5 block text-[9px] uppercase tracking-[0.13em] text-[#000B36]/32">{record.team.abbreviation}</span> : null}
      </span>
    </Link>
  );
}

function DetailedTable({ records }) {
  const [sort, setSort] = useState({ key: "rank", direction: "asc" });
  const rankedRows = sortLeagueStandings(records, sort);
  const officialRankOrder = sort.key === "rank" && sort.direction === "asc";
  const handleSort = (key) => setSort((previous) => {
    if (previous.key === key) {
      return { key, direction: previous.direction === "asc" ? "desc" : "asc" };
    }
    return { key, direction: key === "team" || key === "rank" ? "asc" : "desc" };
  });
  const statCell = "block min-w-0 whitespace-nowrap px-0.5 py-1.5 text-center tabular-nums before:mb-1 before:block before:text-[8px] before:font-black before:uppercase before:text-[#000B36]/45 before:content-[attr(data-label)] lg:table-cell lg:px-1 lg:py-3 lg:before:hidden";

  return (
    <div className="min-w-0 rounded-[1.75rem] border border-[#000B36]/10 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 rounded-t-[1.75rem] bg-[#000B36] px-3 py-3 text-xs font-bold text-white lg:hidden">
        <label htmlFor="league-standings-sort">Sort by</label>
        <select id="league-standings-sort" value={sort.key} onChange={(event) => handleSort(event.target.value)} className="min-w-0 rounded-lg bg-white px-2 py-1.5 text-[#000B36]">
          {LEAGUE_STANDINGS_COLUMNS.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" onClick={() => handleSort(sort.key)} className="rounded-lg border border-white/30 px-2 py-1.5" aria-label={sort.direction === "asc" ? "Change to descending" : "Change to ascending"}>{sort.direction === "asc" ? "Ascending ↑" : "Descending ↓"}</button>
      </div>
      <table className="block w-full border-collapse text-xs lg:table lg:table-fixed xl:text-sm">
        <colgroup className="hidden lg:table-column-group">
          {LEAGUE_STANDINGS_COLUMNS.map(({ key }) => (
            <col key={key} style={key === "rank" ? { width: "3%" } : key === "team" ? { width: "23%" } : key === "last10" ? { width: "7%" } : key === "streak" ? { width: "6%" } : undefined} />
          ))}
        </colgroup>
        <thead className="hidden bg-[#000B36] text-white lg:table-header-group">
          <tr className="text-[9px] font-black uppercase xl:tracking-[0.08em]">
            {LEAGUE_STANDINGS_COLUMNS.map(({ key, label }) => {
              const active = sort.key === key;
              const direction = active ? sort.direction : null;
              return (
                <th key={key} scope="col" aria-sort={active ? direction === "asc" ? "ascending" : "descending" : "none"} className={`px-0.5 py-0 first:rounded-tl-[1.65rem] last:rounded-tr-[1.65rem] ${key === "team" ? "text-left" : "text-center"}`}>
                  <button type="button" onClick={() => handleSort(key)} title={`Sort by ${label}`} className={`inline-flex w-full min-h-11 items-center gap-0.5 whitespace-nowrap py-3.5 transition hover:text-cyan-200 xl:gap-1 ${key === "team" ? "justify-start px-2" : "justify-center"}`}>
                    <span>{label}</span>
                    <span className={`text-[8px] ${active ? "opacity-100" : "opacity-40"}`} aria-hidden="true">{active ? direction === "asc" ? "▲" : "▼" : "↕"}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="block lg:table-row-group">
          {rankedRows.map(({ record, officialRank }, index) => {
            const last10 = record.last10 || { wins: 0, losses: 0, otl: 0 };
            const streak = record.streak || 0;
            return (
              <Fragment key={record.team.slug}>
                <tr className="grid grid-cols-7 border-t border-[#000B36]/8 bg-white px-1 py-2 even:bg-[#FAFBFD] last:rounded-b-[1.65rem] lg:table-row lg:px-0 lg:py-0">
                  <td className="flex items-center justify-center px-1 py-2 text-center text-xs font-black text-[#000B36]/45 lg:table-cell lg:py-3" title="Official AVHL rank">{officialRank}</td>
                  <td className="col-span-6 block min-w-0 px-2 py-2 lg:table-cell lg:py-3"><TeamCell record={record} wrapName /></td>
                  <td data-label="GP" className={statCell + " font-black"}>{record.gp}</td>
                  <td data-label="W" className={statCell + " font-black"}>{record.wins}</td>
                  <td data-label="L" className={statCell + " font-black"}>{record.losses}</td>
                  <td data-label="OTL" className={statCell + " font-black"}>{record.otl}</td>
                  <td data-label="PTS" className={statCell + " font-black xl:text-base"}>{record.pts}</td>
                  <td data-label="PTS%" className={statCell + " font-bold"}>{pct(record.ptsPct)}</td>
                  <td data-label="RW" className={statCell + " font-black"}>{record.rw}</td>
                  <td data-label="GF/G" className={statCell + " font-bold"}>{perGame(record.gfPerGame)}</td>
                  <td data-label="GA/G" className={statCell + " font-bold"}>{perGame(record.gaPerGame)}</td>
                  <td data-label="GF" className={statCell + " font-bold"}>{record.gf}</td>
                  <td data-label="GA" className={statCell + " font-bold"}>{record.ga}</td>
                  <td data-label="GD" className={statCell + ` font-black ${record.gd > 0 ? "text-emerald-700" : record.gd < 0 ? "text-[#A90117]" : ""}`}>{record.gd > 0 ? `+${record.gd}` : record.gd}</td>
                  <td data-label="L10" className={statCell + " font-black"} title="Last 10 games: W-L-OTL">{last10.wins}-{last10.losses}-{last10.otl}</td>
                  <td data-label="Streak" className={statCell + ` font-black ${streak > 0 ? "text-emerald-700" : streak < 0 ? "text-[#A90117]" : ""}`} title="Current streak; overtime and shootout losses count as losses">{streak > 0 ? `W${streak}` : streak < 0 ? `L${-streak}` : "—"}</td>
                </tr>
                {officialRankOrder && index === 36 ? (
                  <tr aria-hidden="true" className="block lg:table-row">
                    <td colSpan={LEAGUE_STANDINGS_COLUMNS.length} className="block p-0 lg:table-cell">
                      <div className="relative flex h-8 items-center justify-center border-y-2 border-[#A90117]/70 bg-[#A90117]/[0.045]">
                        <span className="rounded-full bg-white px-4 py-1 text-[9px] font-black uppercase tracking-[0.18em] text-[#A90117] shadow-[0_0_0_1px_rgba(169,1,23,0.12)]">
                          Relegation line · Bottom 3
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CompactTable({ title, eyebrow, records, labelForIndex, accent = false }) {
  return (
    <section className="overflow-hidden rounded-[1.65rem] border border-[#000B36]/10 bg-white shadow-sm">
      <div className={`border-b border-[#000B36]/8 px-4 py-3.5 ${accent ? "bg-[#000B36] text-white" : "bg-[#F5F7FB]"}`}>
        {eyebrow ? <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${accent ? "text-cyan-200" : "text-[#A90117]"}`}>{eyebrow}</p> : null}
        <h3 className="mt-0.5 text-lg font-black">{title}</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-[11px]">
          <thead className={accent ? "bg-[#000B36] text-white" : "bg-white text-[#000B36]/55"}>
            <tr className="border-b border-[#000B36]/8 text-[8px] font-black uppercase tracking-[0.1em]">
              {["", "Team", "GP", "W", "L", "OTL", "PTS", "PTS%", "RW", "GD"].map((heading, index) => (
                <th key={`${heading}-${index}`} className={`px-2 py-2.5 ${heading === "Team" ? "text-left" : "text-center"}`}>{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.map((record, index) => (
              <tr key={record.team.slug} className="border-t border-[#000B36]/7 bg-white even:bg-[#FAFBFD]">
                <td className="whitespace-nowrap px-2 py-2.5 text-center text-[9px] font-black uppercase tracking-[0.06em] text-[#A90117]">{labelForIndex ? labelForIndex(index, record) : index + 1}</td>
                <td className="max-w-[180px] px-2 py-2.5"><TeamCell record={record} compact /></td>
                <td className="px-2 py-2.5 text-center font-bold">{record.gp}</td>
                <td className="px-2 py-2.5 text-center font-bold">{record.wins}</td>
                <td className="px-2 py-2.5 text-center font-bold">{record.losses}</td>
                <td className="px-2 py-2.5 text-center font-bold">{record.otl}</td>
                <td className="px-2 py-2.5 text-center text-[12px] font-black">{record.pts}</td>
                <td className="px-2 py-2.5 text-center font-bold">{pct(record.ptsPct)}</td>
                <td className="px-2 py-2.5 text-center font-bold">{record.rw}</td>
                <td className={`px-2 py-2.5 text-center font-black ${record.gd > 0 ? "text-emerald-700" : record.gd < 0 ? "text-[#A90117]" : ""}`}>{record.gd > 0 ? `+${record.gd}` : record.gd}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const LIVE_BOARD_WIDTH = 1180;
const LIVE_BOARD_HEIGHT = 610;
const LIVE_NODE = 44;

const LIVE_X = {
  west: { qualifier: 82, round1: 230, round2: 390, conference: 515 },
  east: { qualifier: 1098, round1: 950, round2: 790, conference: 665 },
};

// Every next-round slot is centered exactly between the two teams feeding it.
// Keeping that geometry consistent makes the connectors short, square and easy
// to follow instead of forcing long vertical detours between rounds.
const LIVE_Y = {
  qualifier: [[118, 170], [402, 454]],
  round1: [[92, 144], [214, 266], [376, 428], [498, 550]],
  round2: [[118, 240], [402, 524]],
  conference: [[179, 463]],
  final: 321,
};

const LIVE_FINAL_X = { west: 560, east: 620 };

function liveSeed(data, number) {
  return data?.seeds?.find((record) => record.seed === number) || null;
}

function LiveLogoNode({ record, seed, x, y, side, placeholder }) {
  const actualSeed = seed ?? record?.seed;
  const content = (
    <div
      className="absolute z-20 h-11 w-11 -translate-x-1/2 -translate-y-1/2"
      style={{ left: x, top: y }}
      title={record ? `#${actualSeed} ${record.team.name}` : placeholder || "Projected winner"}
    >
      {record ? (
        <span className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[9px] font-black tabular-nums text-[#000B36]/45 ${side === "east" ? "left-full ml-2" : "right-full mr-2"}`}>
          #{actualSeed}
        </span>
      ) : null}
      {record ? (
        <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#000B36]/10 bg-white p-2 shadow-sm transition hover:-translate-y-0.5 hover:border-[#18BDFC] hover:shadow-md">
          <Image src={record.team.assets.logo} alt={record.team.name} width={40} height={40} className="h-full w-full object-contain" />
        </span>
      ) : (
        <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-dashed border-[#000B36]/16 bg-white/80 text-[8px] font-black uppercase tracking-[0.08em] text-[#000B36]/26">
          {placeholder || "W"}
        </span>
      )}
    </div>
  );

  if (!record) return content;
  return (
    <Link href={`/teams/${record.team.slug}`} className="contents">
      {content}
    </Link>
  );
}

function seriesPath(x, y1, y2, targetX, targetY, direction) {
  const sign = direction === "right" ? 1 : -1;
  const sourceEdge = x + sign * (LIVE_NODE / 2);
  const targetEdge = targetX - sign * (LIVE_NODE / 2);
  const mergeX = sourceEdge + sign * Math.min(54, Math.max(28, Math.abs(targetEdge - sourceEdge) * 0.42));
  const midpointY = (y1 + y2) / 2;
  const targetLeadX = targetEdge - sign * 18;

  // Most slots sit exactly on midpointY. The small optional final elbow keeps
  // this robust if a future layout nudges a target a few pixels vertically.
  const tail = Math.abs(targetY - midpointY) < 0.5
    ? `H ${targetEdge}`
    : `H ${targetLeadX} V ${targetY} H ${targetEdge}`;

  return `M ${sourceEdge} ${y1} H ${mergeX} M ${sourceEdge} ${y2} H ${mergeX} M ${mergeX} ${y1} V ${y2} M ${mergeX} ${midpointY} ${tail}`;
}

function LiveBracketLines() {
  const paths = [];

  for (const side of ["west", "east"]) {
    const direction = side === "west" ? "right" : "left";
    const x = LIVE_X[side];

    // Qualifiers feed the open Round 1 slots.
    paths.push(seriesPath(x.qualifier, ...LIVE_Y.qualifier[0], x.round1, LIVE_Y.round1[0][1], direction));
    paths.push(seriesPath(x.qualifier, ...LIVE_Y.qualifier[1], x.round1, LIVE_Y.round1[2][1], direction));

    // Each Round 1 series feeds one precisely centered Round 2 slot.
    paths.push(seriesPath(x.round1, ...LIVE_Y.round1[0], x.round2, LIVE_Y.round2[0][0], direction));
    paths.push(seriesPath(x.round1, ...LIVE_Y.round1[1], x.round2, LIVE_Y.round2[0][1], direction));
    paths.push(seriesPath(x.round1, ...LIVE_Y.round1[2], x.round2, LIVE_Y.round2[1][0], direction));
    paths.push(seriesPath(x.round1, ...LIVE_Y.round1[3], x.round2, LIVE_Y.round2[1][1], direction));

    // Round 2 winners form the Conference Final.
    paths.push(seriesPath(x.round2, ...LIVE_Y.round2[0], x.conference, LIVE_Y.conference[0][0], direction));
    paths.push(seriesPath(x.round2, ...LIVE_Y.round2[1], x.conference, LIVE_Y.conference[0][1], direction));

    // Conference Final winner advances straight into its League Final slot.
    paths.push(seriesPath(
      x.conference,
      ...LIVE_Y.conference[0],
      LIVE_FINAL_X[side],
      LIVE_Y.final,
      direction,
    ));
  }

  // League Final teams sit side-by-side. Their short center connector drops
  // directly to the champion marker instead of looping around the middle.
  paths.push(`M ${LIVE_FINAL_X.west + LIVE_NODE / 2} ${LIVE_Y.final} H ${LIVE_FINAL_X.east - LIVE_NODE / 2} M 590 ${LIVE_Y.final} V 382`);

  return (
    <svg className="pointer-events-none absolute inset-0 z-0" width={LIVE_BOARD_WIDTH} height={LIVE_BOARD_HEIGHT} viewBox={`0 0 ${LIVE_BOARD_WIDTH} ${LIVE_BOARD_HEIGHT}`} aria-hidden="true">
      {paths.map((d, index) => (
        <path key={index} d={d} fill="none" stroke="rgba(0,11,54,0.22)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

function RoundLabel({ x, children }) {
  return (
    <div className="absolute top-4 z-10 -translate-x-1/2 text-center" style={{ left: x }}>
      <p className="whitespace-nowrap text-[9px] font-black uppercase tracking-[0.16em] text-[#000B36]/38">{children}</p>
    </div>
  );
}

function LiveBracketSide({ data, side }) {
  const x = LIVE_X[side];
  const s = (number) => liveSeed(data, number);

  return (
    <>
      <div className="absolute top-10 z-10 -translate-x-1/2 text-center" style={{ left: x.qualifier }}>
        <p className="whitespace-nowrap text-[9px] font-black uppercase tracking-[0.16em] text-[#A90117]">{data.conference} Conference</p>
      </div>

      <RoundLabel x={x.qualifier}>Qualifier</RoundLabel>
      <RoundLabel x={x.round1}>Round 1</RoundLabel>
      <RoundLabel x={x.round2}>Round 2</RoundLabel>
      <RoundLabel x={x.conference}>Conf. Final</RoundLabel>

      <LiveLogoNode record={s(8)} x={x.qualifier} y={LIVE_Y.qualifier[0][0]} side={side} />
      <LiveLogoNode record={s(9)} x={x.qualifier} y={LIVE_Y.qualifier[0][1]} side={side} />
      <LiveLogoNode record={s(7)} x={x.qualifier} y={LIVE_Y.qualifier[1][0]} side={side} />
      <LiveLogoNode record={s(10)} x={x.qualifier} y={LIVE_Y.qualifier[1][1]} side={side} />

      <LiveLogoNode record={s(1)} x={x.round1} y={LIVE_Y.round1[0][0]} side={side} />
      <LiveLogoNode x={x.round1} y={LIVE_Y.round1[0][1]} side={side} placeholder="8/9" />
      <LiveLogoNode record={s(4)} x={x.round1} y={LIVE_Y.round1[1][0]} side={side} />
      <LiveLogoNode record={s(5)} x={x.round1} y={LIVE_Y.round1[1][1]} side={side} />
      <LiveLogoNode record={s(2)} x={x.round1} y={LIVE_Y.round1[2][0]} side={side} />
      <LiveLogoNode x={x.round1} y={LIVE_Y.round1[2][1]} side={side} placeholder="7/10" />
      <LiveLogoNode record={s(3)} x={x.round1} y={LIVE_Y.round1[3][0]} side={side} />
      <LiveLogoNode record={s(6)} x={x.round1} y={LIVE_Y.round1[3][1]} side={side} />

      {LIVE_Y.round2.flat().map((y, index) => <LiveLogoNode key={`r2-${side}-${index}`} x={x.round2} y={y} side={side} placeholder="W" />)}
      {LIVE_Y.conference[0].map((y, index) => <LiveLogoNode key={`cf-${side}-${index}`} x={x.conference} y={y} side={side} placeholder="W" />)}
    </>
  );
}

function LiveBracketBoard({ conferences }) {
  const west = conferences.find((item) => item.conference === "Western") || conferences[0];
  const east = conferences.find((item) => item.conference === "Eastern") || conferences[1];

  return (
    <div className="overflow-x-auto rounded-[2rem] border border-[#000B36]/10 bg-white shadow-sm">
      <div className="relative mx-auto max-w-full" style={{ width: LIVE_BOARD_WIDTH, height: LIVE_BOARD_HEIGHT }}>
        <div className="absolute left-1/2 top-10 z-10 -translate-x-1/2 text-center">
          <p className="text-[8px] font-black uppercase tracking-[0.16em] text-[#A90117]">2026–27 projected playoffs</p>
          <p className="mt-0.5 text-lg font-black">League Final</p>
        </div>
        <LiveBracketLines />
        <LiveBracketSide data={west} side="west" />
        <LiveBracketSide data={east} side="east" />

        <LiveLogoNode x={LIVE_FINAL_X.west} y={LIVE_Y.final} side="west" placeholder="W" />
        <LiveLogoNode x={LIVE_FINAL_X.east} y={LIVE_Y.final} side="east" placeholder="E" />
        <div className="absolute left-1/2 top-[382px] z-20 -translate-x-1/2 rounded-full bg-[#000B36] px-4 py-2 text-[8px] font-black uppercase tracking-[0.14em] text-cyan-200">
          Champion
        </div>
      </div>
    </div>
  );
}

function LeagueView({ league }) {
  return (
    <div>
      <ViewHeading eyebrow="All 40 clubs" title="League standings" detail="Official AVHL tiebreakers by default. Click any column heading to sort; the # column always shows official rank." />
      <DetailedTable records={league} />
    </div>
  );
}

function ConferenceView({ conferences }) {
  return (
    <div>
      <ViewHeading eyebrow="Two conferences" title="Conference standings" detail="All 20 teams in each conference, ranked without regard to divisional playoff position." />
      <div className="grid gap-6 xl:grid-cols-2">
        {conferences.map((conference) => (
          <CompactTable key={conference.conference} title={`${conference.conference} Conference`} eyebrow="Conference table" records={conference.conferenceRecords} />
        ))}
      </div>
    </div>
  );
}

function DivisionView({ conferences }) {
  const divisions = conferences.flatMap((conference) => conference.divisionSections);
  return (
    <div>
      <ViewHeading eyebrow="Four divisions" title="Division standings" detail="Every division is shown in full. PCF is Pacific and MET is Metropolitan; Eastern refers only to the conference." />
      <div className="grid gap-6 xl:grid-cols-2">
        {divisions.map((division) => {
          const meta = DIVISION_META[division.name];
          return (
            <CompactTable
              key={division.name}
              title={`${meta.code} · ${meta.label} Division`}
              eyebrow="Division table"
              records={division.records}
            />
          );
        })}
      </div>
    </div>
  );
}

function WildCardView({ conferences }) {
  return (
    <div>
      <ViewHeading eyebrow="Playoff race" title="Wild card standings" detail="Each conference shows its six automatic divisional spots, four current wild cards, and the 10 teams outside the projected field." />
      <div className="grid gap-7 xl:grid-cols-2">
        {conferences.map((conference) => (
          <section key={conference.conference} className="rounded-[2rem] border border-[#000B36]/10 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3 px-1">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#A90117]">Current playoff field</p>
                <h3 className="mt-1 text-3xl font-black">{conference.conference} Conference</h3>
              </div>
              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-[#000B36]/35">6 division spots + 4 WC</p>
            </div>
            <div className="space-y-4">
              {conference.divisionSections.map((division) => {
                const meta = DIVISION_META[division.name];
                return (
                  <CompactTable
                    key={division.name}
                    title={`${meta.code} · Top 3`}
                    records={division.topThree}
                    labelForIndex={(index) => `${meta.code} ${index + 1}`}
                  />
                );
              })}
              <CompactTable
                title="Wild Cards"
                eyebrow="Remaining conference teams"
                records={conference.wildCards}
                labelForIndex={(index) => `WC ${index + 1}`}
                accent
              />
              <CompactTable
                title="Outside Looking In"
                eyebrow="Next in the conference race"
                records={conference.outside}
                labelForIndex={(index) => index + 11}
              />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function BracketView({ conferences, completedGames }) {
  return (
    <div>
      <ViewHeading eyebrow="Projected postseason" title="Live bracket" detail="One connected playoff bracket. Division winners seed 1–2, second-place teams 3–4, third-place teams 5–6, and wild cards 7–10." />
      {completedGames === 0 ? (
        <div className="mb-5 rounded-2xl border border-[#18BDFC]/25 bg-cyan-50 px-4 py-3 text-xs font-bold leading-5 text-[#000B36]/65">
          Preseason preview: all clubs are tied at 0–0–0, so the current 1–10 seeds are shown only to preview the bracket format. The bracket will reseed automatically from live standings once games are played.
        </div>
      ) : null}
      <LiveBracketBoard conferences={conferences} />
      <p className="mt-3 text-xs font-semibold leading-5 text-[#000B36]/38">
        Team logos are clickable. Small numbers beside each logo are the current projected conference seeds; outlined nodes represent future series winners.
      </p>
    </div>
  );
}

function ViewHeading({ eyebrow, title, detail }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#A90117]">{eyebrow}</p>
        <h2 className="mt-1 text-3xl font-black tracking-tight md:text-4xl">{title}</h2>
      </div>
      <p className="max-w-2xl text-sm font-semibold leading-6 text-[#000B36]/45">{detail}</p>
    </div>
  );
}

export default function StandingsViews({ league, conferences, completedGames }) {
  const [view, setView] = useState("league");

  return (
    <>
      <div className="mb-9 flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="overflow-x-auto pb-1">
          <div className="inline-flex min-w-max rounded-full border border-[#000B36]/10 bg-white p-1.5 shadow-sm">
            {VIEW_OPTIONS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`rounded-full px-5 py-2.5 text-xs font-black transition sm:px-6 ${view === id ? "bg-[#000B36] text-white shadow-sm" : "text-[#000B36]/55 hover:bg-[#F3F6FA] hover:text-[#000B36]"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Link href="/standings/tiebreakers" className="inline-flex w-fit items-center gap-2 rounded-full border border-[#000B36]/12 bg-white px-5 py-3 text-[10px] font-black uppercase tracking-[0.13em] text-[#000B36] shadow-sm transition hover:border-[#A90117]/35 hover:text-[#A90117]">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#A90117] text-[9px] text-white">7</span>
          Tiebreakers
        </Link>
      </div>

      {view === "league" ? <LeagueView league={league} /> : null}
      {view === "conference" ? <ConferenceView conferences={conferences} /> : null}
      {view === "division" ? <DivisionView conferences={conferences} /> : null}
      {view === "wildcard" ? <WildCardView conferences={conferences} /> : null}
      {view === "bracket" ? <BracketView conferences={conferences} completedGames={completedGames} /> : null}
    </>
  );
}
