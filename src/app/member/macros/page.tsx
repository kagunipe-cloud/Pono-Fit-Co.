"use client";

import { useCallback, useEffect, useState } from "react";
import ClientNavLink from "@/components/ClientNavLink";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDateForDisplay, formatInAppTz, formatWeekdayShortInAppTz, todayInAppTz, weekStartInAppTz, addDaysToDateStr } from "@/lib/app-timezone";
import { useAppTimezone } from "@/lib/settings-context";
import MacroWeekCalendar, { type MacroDaySummary } from "@/components/member/MacroWeekCalendar";

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(typeof window !== "undefined" && window.innerWidth < 640);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return isMobile;
}

type JournalDay = { id: number; member_id: string; date: string; created_at: string };
type MacroGoals = { calories_goal: number | null; protein_pct: number | null; fat_pct: number | null; carbs_pct: number | null; weight_goal: number | null; fiber_goal: number | null };
type DaySummary = MacroDaySummary;

function weekLabel(monday: string, tz: string): string {
  const d = new Date(monday + "T12:00:00Z");
  const sun = new Date(d);
  sun.setUTCDate(sun.getUTCDate() + 6);
  const monStr = formatInAppTz(d, { month: "short", day: "numeric" }, tz);
  const sunStr = formatInAppTz(sun, { month: "short", day: "numeric", year: "numeric" }, tz);
  return `${monStr} – ${sunStr}`;
}

function daySlug(d: string, tz: string): string {
  return formatWeekdayShortInAppTz(d, tz);
}

const WEIGH_IN_RANGE_DAYS: Record<"week" | "month" | "3m" | "6m" | "1y", number> = {
  week: 7,
  month: 30,
  "3m": 90,
  "6m": 180,
  "1y": 365,
};

export default function MemberMacrosPage() {
  const router = useRouter();
  const tz = useAppTimezone();
  const isMobile = useIsMobile();
  const [weeks, setWeeks] = useState<string[]>([]);
  const [daysByWeek, setDaysByWeek] = useState<Record<string, JournalDay[]>>({});
  const [loading, setLoading] = useState(true);
  const [selectedWeek, setSelectedWeek] = useState<string | null>(null);

  const [goals, setGoals] = useState<MacroGoals>({ calories_goal: null, protein_pct: null, fat_pct: null, carbs_pct: null, weight_goal: null, fiber_goal: null });
  const [goalsDraft, setGoalsDraft] = useState<MacroGoals>({ calories_goal: null, protein_pct: null, fat_pct: null, carbs_pct: null, weight_goal: null, fiber_goal: null });
  const [goalsEditing, setGoalsEditing] = useState(false);
  const [savingGoals, setSavingGoals] = useState(false);
  const [weekSummary, setWeekSummary] = useState<Record<string, DaySummary> | null>(null);
  const [calendarWeekSummary, setCalendarWeekSummary] = useState<Record<string, DaySummary> | null>(null);
  const [loadingCalendarWeek, setLoadingCalendarWeek] = useState(true);
  const [weekOffset, setWeekOffset] = useState(0);
  const [weighIns, setWeighIns] = useState<{ date: string; weight: number }[]>([]);
  const [weightChartRange, setWeightChartRange] = useState<"week" | "month" | "3m" | "6m" | "1y">("1y");
  /** Point index whose weight label is shown on hover; last point always shows its label. */
  const [weightChartHoverIndex, setWeightChartHoverIndex] = useState<number | null>(null);

  const today = todayInAppTz(tz);
  const thisWeekMonday = weekStartInAppTz(today, tz);
  const calendarWeekStart = addDaysToDateStr(thisWeekMonday, weekOffset * 7);
  const weekList = weeks.includes(thisWeekMonday) ? weeks : [thisWeekMonday, ...weeks];
  const historyWeeks = weekList.filter((monday) => monday !== thisWeekMonday);

  const fetchCalendarWeekSummary = useCallback(() => {
    setLoadingCalendarWeek(true);
    fetch(`/api/member/journal/days/summary?week=${calendarWeekStart}`)
      .then((res) => (res.ok ? res.json() : {}))
      .then((summary: Record<string, DaySummary>) => setCalendarWeekSummary(summary))
      .catch(() => setCalendarWeekSummary(null))
      .finally(() => setLoadingCalendarWeek(false));
  }, [calendarWeekStart]);

  useEffect(() => {
    fetchCalendarWeekSummary();
  }, [fetchCalendarWeekSummary]);

  const fetchWeeks = useCallback(() => {
    fetch("/api/member/journal/weeks")
      .then((res) => {
        if (res.status === 401) {
          router.replace("/login");
          return [];
        }
        return res.json();
      })
      .then((list: string[]) => setWeeks(Array.isArray(list) ? list : []))
      .catch(() => setWeeks([]))
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    fetchWeeks();
  }, [fetchWeeks]);

  useEffect(() => {
    fetch("/api/member/macro-goals")
      .then((r) => (r.ok ? r.json() : null))
      .then((g: MacroGoals | null) => {
        if (g) {
          const withExtras = { ...g, weight_goal: g.weight_goal ?? null, fiber_goal: g.fiber_goal ?? null };
          setGoals(withExtras);
          setGoalsDraft(withExtras);
        }
      })
      .catch(() => {});
  }, []);

  function saveGoals() {
    setSavingGoals(true);
    fetch("/api/member/macro-goals", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(goalsDraft),
    })
      .then((r) => {
        if (r.ok) {
          setGoals(goalsDraft);
          setGoalsEditing(false);
          fetchCalendarWeekSummary();
        }
      })
      .finally(() => setSavingGoals(false));
  }

  function clearGoals() {
    setSavingGoals(true);
    const cleared = { calories_goal: null, protein_pct: null, fat_pct: null, carbs_pct: null, weight_goal: null, fiber_goal: null };
    fetch("/api/member/macro-goals", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cleared),
    })
      .then((r) => {
        if (r.ok) {
          setGoals(cleared);
          setGoalsDraft(cleared);
          setGoalsEditing(false);
          fetchCalendarWeekSummary();
        }
      })
      .finally(() => setSavingGoals(false));
  }

  const hasAnyGoal = (goals.calories_goal != null && goals.calories_goal > 0) ||
    goals.protein_pct != null || goals.fat_pct != null || goals.carbs_pct != null ||
    (goals.weight_goal != null && goals.weight_goal > 0) ||
    (goals.fiber_goal != null && goals.fiber_goal > 0);

  function fetchDaysForWeek(weekStart: string) {
    fetch(`/api/member/journal/days?week=${weekStart}`)
      .then((res) => res.ok ? res.json() : [])
      .then((list: JournalDay[]) => {
        setDaysByWeek((prev) => ({ ...prev, [weekStart]: list }));
      })
      .catch(() => {});
    fetch(`/api/member/journal/days/summary?week=${weekStart}`)
      .then((res) => (res.ok ? res.json() : {}))
      .then((summary: Record<string, DaySummary>) => setWeekSummary(summary))
      .catch(() => setWeekSummary(null));
  }

  useEffect(() => {
    if (selectedWeek) {
      fetchDaysForWeek(selectedWeek);
    } else {
      setWeekSummary(null);
    }
  }, [selectedWeek]);

  const toDate = today;
  useEffect(() => {
    const days = WEIGH_IN_RANGE_DAYS[weightChartRange];
    const from = new Date(toDate + "T12:00:00Z");
    from.setUTCDate(from.getUTCDate() - days);
    const fromStr = from.toISOString().slice(0, 10);
    fetch(`/api/member/weigh-ins?from=${fromStr}&to=${toDate}`)
      .then((r) => (r.ok ? r.json() : { weigh_ins: [] }))
      .then((data: { weigh_ins?: { date: string; weight: number }[] }) => setWeighIns(Array.isArray(data.weigh_ins) ? data.weigh_ins : []))
      .catch(() => setWeighIns([]));
  }, [weightChartRange, toDate]);

  if (loading) return <div className="p-8 text-center text-stone-500">Loading…</div>;

  const pctSum = (goalsDraft.protein_pct ?? 0) + (goalsDraft.fat_pct ?? 0) + (goalsDraft.carbs_pct ?? 0);

  return (
    <div className="max-w-2xl mx-auto p-6">
      <h1 className="text-2xl font-bold text-stone-800 mb-2">My Macros</h1>
      <p className="text-stone-600 text-sm mb-6">Daily Food Journal — log meals and snacks, track macros by day and by week.</p>

      {/* CTA: Book session with Exercise Physiologist */}
      <div className="mb-6 p-4 rounded-xl border border-brand-200 bg-brand-50">
        <p className="text-stone-700 text-sm font-medium mb-2">Need help setting or hitting a goal?</p>
        <p className="text-stone-600 text-sm mb-3">Book a session with our Exercise Physiologist to get personalized macro and nutrition guidance.</p>
        <ClientNavLink
          href="/member/book-pt"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700"
        >
          Book a session →
        </ClientNavLink>
      </div>

      {/* Weight chart — data from daily weigh-ins in journal */}
      <div className="mb-6 p-4 rounded-xl border border-stone-200 bg-white overflow-x-hidden">
        <h2 className="font-semibold text-stone-800 mb-2">My Weight Management Odyssey</h2>
        <p className="text-xs text-stone-500 mb-3">From your daily weigh-ins in the journal. Toggle the range below.</p>
        <div className="flex flex-wrap gap-2 mb-3">
          {(["week", "month", "3m", "6m", "1y"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setWeightChartRange(r)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium ${weightChartRange === r ? "bg-brand-600 text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"}`}
            >
              {r === "3m" ? "3 months" : r === "6m" ? "6 months" : r === "1y" ? "1 year" : r === "month" ? "Month" : "Week"}
            </button>
          ))}
        </div>
        {weighIns.length === 0 ? (
          <p className="text-sm text-stone-500">Log a weight in your journal to see the chart.</p>
        ) : (
          <>
          <div className="flex w-full justify-center">
            <div
              className={`relative min-w-0 ${isMobile ? "w-full aspect-[495/385] min-h-[240px] max-w-full" : "w-full max-w-[562px] h-[380px] min-h-[320px]"}`}
            >
            <svg
              viewBox={isMobile ? "7 -55 495 385" : "-35 -55 570 385"}
              className="w-full h-full block"
              preserveAspectRatio="xMidYMid meet"
              onPointerLeave={() => setWeightChartHoverIndex(null)}
            >
              {(() => {
                const pts = weighIns.map((w) => ({ x: w.date, y: w.weight }));
                const goalWeight = goals.weight_goal != null && goals.weight_goal > 0 ? goals.weight_goal : null;
                const dataMin = pts.length > 0 ? Math.min(...pts.map((p) => p.y)) : 0;
                const dataMax = pts.length > 0 ? Math.max(...pts.map((p) => p.y)) : 0;
                let minY = goalWeight != null ? Math.min(dataMin, goalWeight) : dataMin;
                let maxY = goalWeight != null ? Math.max(dataMax, goalWeight) : dataMax;
                // When goal is at or below min (losing weight), add padding below so the ocean strip has room
                if (goalWeight != null && goalWeight <= minY && pts.length > 0) {
                  const padding = Math.max(5, (maxY - minY) * 0.15);
                  minY = goalWeight - padding;
                }
                const range = maxY - minY || 1;
                const chartLeft = 52;
                const chartRight = 456;
                const chartTop = 18;
                const chartBottom = 288;
                const chartWidth = chartRight - chartLeft;
                const chartHeight = chartBottom - chartTop;
                const yToPx = (value: number) => chartBottom - ((value - minY) / range) * chartHeight;
                const xMaxIndex = Math.max(1, pts.length - 1);
                const xSpan = chartWidth * 0.75; // last point at 3/4 of width from y-axis
                const xs = pts.map((_, i) => chartLeft + (i / xMaxIndex) * xSpan);
                const ys = pts.map((p) => yToPx(p.y));
                const poly = pts.map((_, i) => `${xs[i]},${ys[i]}`).join(" ");

                const lastRecordedWeight = pts.length > 0 ? pts[pts.length - 1].y : null;
                const goalLineY = goalWeight != null ? yToPx(goalWeight) : null;
                const goalStripHeight = goalLineY != null ? chartBottom - goalLineY : 0;
                const goalTopY = goalLineY;

                // Y-axis ticks (weight labels)
                const yTicks = 5;
                const yTickValues: number[] = [];
                for (let i = 0; i <= yTicks; i++) {
                  yTickValues.push(minY + (range * i) / yTicks);
                }

                // X-axis: first, last, and optionally middle date
                const xTickIndices = pts.length <= 3
                  ? pts.map((_, i) => i)
                  : [0, Math.floor(pts.length / 2), pts.length - 1];

                return (
                  <>
                    {/* Y-axis line */}
                    <line x1={chartLeft} y1={chartTop} x2={chartLeft} y2={chartBottom} stroke="#e5e7eb" strokeWidth="2" />
                    {/* Y-axis labels */}
                    {yTickValues.map((v, i) => {
                      const y = yToPx(v);
                      return (
                        <g key={i}>
                          <line x1={chartLeft} y1={y} x2={chartLeft - 8} y2={y} stroke="#d1d5db" strokeWidth="2" />
                          <text x={chartLeft - 12} y={y + 7} textAnchor="end" fontSize="20" fill="#6b7280" fontFamily="system-ui, sans-serif">
                            {Math.round(v)}
                          </text>
                        </g>
                      );
                    })}
                    {/* X-axis line */}
                    <line x1={chartLeft} y1={chartBottom} x2={chartRight} y2={chartBottom} stroke="#e5e7eb" strokeWidth="2" />
                    {/* X-axis labels (dates) */}
                    {xTickIndices.map((i) => {
                      const d = pts[i].x;
                      const shortDate = d.length >= 10 ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : d;
                      return (
                        <text key={i} x={xs[i]} y={chartBottom + 24} textAnchor="middle" fontSize="20" fill="#6b7280" fontFamily="system-ui, sans-serif">
                          {shortDate}
                        </text>
                      );
                    })}
                    {/* Goal weight: full-width strip from x-axis up; top = goal weight on Y-axis */}
                    {goalWeight != null && goalTopY != null && goalStripHeight > 0 && (
                      <g>
                        <line
                          x1={chartLeft}
                          y1={goalTopY}
                          x2={chartRight}
                          y2={goalTopY}
                          stroke="rgba(6, 95, 70, 0.5)"
                          strokeWidth="2.5"
                          strokeDasharray="10 5"
                        />
                        <image
                          href="/goal-ocean.png"
                          x={chartLeft}
                          y={goalTopY}
                          width={chartWidth}
                          height={goalStripHeight}
                          preserveAspectRatio="none"
                          opacity={1}
                        />
                        <text
                          x={chartRight - 12}
                          y={goalTopY + goalStripHeight / 2 + 7}
                          textAnchor="end"
                          fontSize="20"
                          fontWeight="600"
                          fill="var(--brand-700, #0f766e)"
                          fontFamily="system-ui, sans-serif"
                        >
                          Goal: {goalWeight} lbs
                        </text>
                      </g>
                    )}
                    {/* Weight polyline + points on top of goal ocean */}
                    <polyline points={poly} fill="none" stroke="var(--brand-600, #0d9488)" strokeWidth="4" />
                    {pts.map((p, i) => {
                      const isLast = i === pts.length - 1;
                      const useSubmarine = isLast && goalWeight != null && lastRecordedWeight != null && goalWeight > lastRecordedWeight;
                      const iconW = 92;
                      const iconH = 72;
                      const showWeightLabel = isLast || weightChartHoverIndex === i;
                      return (
                        <g
                          key={p.x}
                          onPointerEnter={() => setWeightChartHoverIndex(i)}
                          style={{ cursor: "pointer" }}
                        >
                          <circle cx={xs[i]} cy={ys[i]} r="22" fill="transparent" />
                          {isLast ? (
                            <image
                              href={useSubmarine ? "/submarine.png" : "/seaplane.png"}
                              x={xs[i] - iconW / 2}
                              y={ys[i] - iconH}
                              width={iconW}
                              height={iconH}
                              preserveAspectRatio="xMidYMax meet"
                              style={{ pointerEvents: "none" }}
                            />
                          ) : (
                            <circle cx={xs[i]} cy={ys[i]} r="5" fill="var(--brand-600)" />
                          )}
                          {showWeightLabel ? (
                            <text
                              x={xs[i]}
                              y={isLast ? ys[i] - iconH - 10 : ys[i] - 14}
                              textAnchor="middle"
                              fontSize="20"
                              fontWeight="600"
                              fill="var(--brand-700, #0f766e)"
                              fontFamily="system-ui, sans-serif"
                              style={{ pointerEvents: "none" }}
                            >
                              {p.y}
                            </text>
                          ) : null}
                        </g>
                      );
                    })}
                  </>
                );
              })()}
            </svg>
            </div>
          </div>
          {goals.weight_goal == null || goals.weight_goal <= 0 ? (
            <p className="text-xs text-stone-500 mt-2">Set a weight goal in the goals section below to show your goal line on the chart.</p>
          ) : null}
          </>
        )}
      </div>

      {/* Daily macro goals + weight goal — show after save unless Edit or Clear */}
      <div className="mb-8 p-4 rounded-xl border border-stone-200 bg-white">
        <h2 className="font-semibold text-stone-800 mb-3">Daily macro goals & weight goal</h2>
        {hasAnyGoal && !goalsEditing ? (
          <div>
            <p className="text-xs text-stone-500 mb-3">Shown until you click Edit or Clear.</p>
            <div className="flex flex-wrap gap-4 items-center text-sm">
              {goals.calories_goal != null && goals.calories_goal > 0 && (
                <span className="text-stone-700"><span className="font-medium text-stone-600">Calories:</span> {goals.calories_goal}</span>
              )}
              {goals.protein_pct != null && <span className="text-stone-700"><span className="font-medium text-stone-600">Protein:</span> {goals.protein_pct}%</span>}
              {goals.fat_pct != null && <span className="text-stone-700"><span className="font-medium text-stone-600">Fat:</span> {goals.fat_pct}%</span>}
              {goals.carbs_pct != null && <span className="text-stone-700"><span className="font-medium text-stone-600">Carbs:</span> {goals.carbs_pct}%</span>}
              {goals.weight_goal != null && goals.weight_goal > 0 && (
                <span className="text-stone-700"><span className="font-medium text-stone-600">Weight goal:</span> {goals.weight_goal} lbs</span>
              )}
              {goals.fiber_goal != null && goals.fiber_goal > 0 && (
                <span className="text-stone-700"><span className="font-medium text-stone-600">Fiber:</span> {goals.fiber_goal}g</span>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => { setGoalsDraft(goals); setGoalsEditing(true); }} className="text-brand-600 hover:underline font-medium">
                  Edit
                </button>
                <button type="button" onClick={clearGoals} disabled={savingGoals} className="text-stone-500 hover:text-stone-700">
                  Clear
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <p className="text-xs text-stone-500 mb-3">Set your daily calorie target, macro percentages, and optional weight goal. Used to chart progress.</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1">Calories</label>
                <input
                  type="number"
                  min="0"
                  step="50"
                  value={goalsDraft.calories_goal ?? ""}
                  onChange={(e) => setGoalsDraft((g) => ({ ...g, calories_goal: e.target.value === "" ? null : parseInt(e.target.value, 10) || 0 }))}
                  placeholder="e.g. 2000"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1">Protein %</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  value={goalsDraft.protein_pct ?? ""}
                  onChange={(e) => setGoalsDraft((g) => ({ ...g, protein_pct: e.target.value === "" ? null : parseFloat(e.target.value) || 0 }))}
                  placeholder="30"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1">Fat %</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  value={goalsDraft.fat_pct ?? ""}
                  onChange={(e) => setGoalsDraft((g) => ({ ...g, fat_pct: e.target.value === "" ? null : parseFloat(e.target.value) || 0 }))}
                  placeholder="30"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1">Carbs %</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  value={goalsDraft.carbs_pct ?? ""}
                  onChange={(e) => setGoalsDraft((g) => ({ ...g, carbs_pct: e.target.value === "" ? null : parseFloat(e.target.value) || 0 }))}
                  placeholder="40"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1">Weight goal (lbs)</label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={goalsDraft.weight_goal ?? ""}
                  onChange={(e) => setGoalsDraft((g) => ({ ...g, weight_goal: e.target.value === "" ? null : parseFloat(e.target.value) || 0 }))}
                  placeholder="e.g. 150"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1">Fiber goal (g)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={goalsDraft.fiber_goal ?? ""}
                  onChange={(e) => setGoalsDraft((g) => ({ ...g, fiber_goal: e.target.value === "" ? null : parseFloat(e.target.value) || 0 }))}
                  placeholder="e.g. 25"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
              </div>
            </div>
            {pctSum > 0 && pctSum !== 100 && (
              <p className="text-xs text-amber-600 mt-2">P+F+C = {pctSum}%. Tip: set two and leave carbs blank to auto-fill (100 − P − F).</p>
            )}
            <div className="flex gap-2 mt-3">
              <button
                type="button"
                onClick={saveGoals}
                disabled={savingGoals}
                className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
              >
                {savingGoals ? "Saving…" : "Save goals"}
              </button>
              {goalsEditing && (
                <button type="button" onClick={() => { setGoalsDraft(goals); setGoalsEditing(false); }} className="px-4 py-2 rounded-lg border border-stone-200 text-stone-600 text-sm hover:bg-stone-50">
                  Cancel
                </button>
              )}
            </div>
          </>
        )}
      </div>

      <div className="mb-8">
        <Link
          href={`/member/macros/day/${today}`}
          className="block p-4 rounded-xl border-2 border-brand-200 bg-brand-50/50 hover:border-brand-300 hover:bg-brand-50 transition-colors"
        >
          <span className="font-semibold text-stone-800">Today&apos;s Journal</span>
          <span className="block text-sm text-stone-500 mt-0.5">
            {formatDateForDisplay(today, tz)}
          </span>
          <span className="text-brand-600 text-sm font-medium mt-1 inline-block">Open journal →</span>
        </Link>
      </div>

      <MacroWeekCalendar
        weekStart={calendarWeekStart}
        today={today}
        tz={tz}
        summary={calendarWeekSummary}
        loading={loadingCalendarWeek}
        isCurrentWeek={weekOffset === 0}
        onPrevWeek={() => setWeekOffset((w) => w - 1)}
        onNextWeek={() => setWeekOffset((w) => w + 1)}
      />

      <h2 className="text-sm font-medium text-stone-500 mb-3">Past weeks</h2>
      {historyWeeks.length === 0 ? (
        <p className="text-stone-500">Open today&apos;s journal and add a meal to get started.</p>
      ) : (
        <ul className="space-y-4">
          {historyWeeks.map((monday) => (
            <li key={monday}>
              <button
                type="button"
                onClick={() => setSelectedWeek(selectedWeek === monday ? null : monday)}
                className="w-full text-left p-4 rounded-xl border border-stone-200 bg-white hover:bg-stone-50"
              >
                <span className="font-medium text-stone-800">{weekLabel(monday, tz)}</span>
              </button>
              {selectedWeek === monday && (
                <>
                  {weekSummary && (() => {
                    const weekDays = Array.from({ length: 7 }, (_, i) => addDaysToDateStr(monday, i));
                    const pastAndToday = weekDays.filter((d) => d <= today);
                    const totals = pastAndToday.reduce((acc, d) => {
                      const s = weekSummary[d];
                      if (s) {
                        acc.cal += s.cal;
                        acc.p += s.p;
                        acc.f += s.f;
                        acc.c += s.c;
                        acc.days++;
                      }
                      return acc;
                    }, { cal: 0, p: 0, f: 0, c: 0, days: 0 });
                    const avgCal = totals.days > 0 ? Math.round(totals.cal / totals.days) : 0;
                    const goalCal = goals.calories_goal ?? 0;
                    return (
                      <div className="mt-2 mb-2 px-4 py-2 rounded-lg bg-stone-100 text-sm text-stone-600">
                        <span className="font-medium text-stone-700">Week summary</span>
                        {" "}· {totals.days} day{totals.days !== 1 ? "s" : ""} logged
                        {totals.cal > 0 && (
                          <> · Total {Math.round(totals.cal).toLocaleString()} cal</>
                        )}
                        {goalCal > 0 && totals.days > 0 && (
                          <> · Avg {avgCal.toLocaleString()} cal/day (goal {goalCal.toLocaleString()})</>
                        )}
                      </div>
                    );
                  })()}
                  <ul className="mt-2 ml-2 pl-4 border-l-2 border-stone-200 space-y-1">
                    {daysByWeek[monday] === undefined ? (
                      <li className="text-stone-400 text-sm py-1">Loading…</li>
                    ) : (
                      (() => {
                        const days = daysByWeek[monday] ?? [];
                        const daySet = new Set(days.map((d) => d.date));
                        const weekDays = Array.from({ length: 7 }, (_, i) => addDaysToDateStr(monday, i));
                        const pastAndToday = weekDays.filter((d) => d <= today);
                        return pastAndToday.map((date) => {
                          const s = weekSummary?.[date];
                          const calStr = s && s.cal > 0 ? ` · ${Math.round(s.cal).toLocaleString()} cal` : "";
                          const pctStr = s && s.cal > 0 && (s.p + s.f + s.c) > 0
                            ? ` · ${Math.round((s.p * 4 / s.cal) * 100)}% P`
                            : "";
                          return (
                            <li key={date}>
                              <Link
                                href={`/member/macros/day/${date}`}
                                className="block py-1.5 text-sm text-stone-700 hover:text-brand-600"
                              >
                                {daySlug(date, tz)} {date} {daySet.has(date) ? "· logged" : ""}{calStr}{pctStr}
                              </Link>
                            </li>
                          );
                        });
                      })()
                    )}
                  </ul>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-8">
        <ClientNavLink href="/member" className="text-brand-600 hover:underline text-sm">
          ← Back to member home
        </ClientNavLink>
      </p>
    </div>
  );
}
