"use client";

import { useEffect, useState, useCallback, useRef, lazy, Suspense } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { formatDateForDisplay, todayInAppTz } from "@/lib/app-timezone";
import { useAppTimezone } from "@/lib/settings-context";
import { getUnitType, MEASUREMENT_OPTIONS, getServingMeasurementOptions, formatPortionLabel, formatServingForDisplay, unitToGrams, entryEditUnits, formatEditQuantityInput, getEditStepForMeasurement } from "@/lib/food-units";
import { validateMacros } from "@/lib/food-quality";
import { pushWithHardFallback } from "@/components/ClientNavLink";
import MacroMealMachine from "@/components/member/MacroMealMachine";

const CameraBarcodeScanner = lazy(() => import("@/components/CameraBarcodeScanner"));

const ADD_FOOD_FETCH_TIMEOUT_MS = 25_000;

/** Set to true to show USDA + OFF search and Favorites. When false, only barcode + AI are shown. */
const SHOW_FOOD_SEARCH = false;

/** Fetch with timeout to avoid getting stuck when APIs (USDA, OFF) are slow or hang. */
async function fetchWithTimeout(url: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ADD_FOOD_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeoutId);
  }
}

type Food = { id: number; name: string; calories: number | null; protein_g: number | null; fat_g: number | null; carbs_g: number | null; fiber_g: number | null; serving_size?: number | null; serving_size_unit?: string | null; serving_description?: string | null; nutrients_per_100g?: number | null; source?: string };
type USDAFoodNutrient = { nutrientId?: number; nutrient?: { id?: number }; nutrientName?: string; unitName?: string; value?: number; amount?: number };
type USDAFoodHit = { fdcId: number; description?: string; foodNutrients?: USDAFoodNutrient[]; servingSize?: number; servingSizeUnit?: string; dataType?: string };

function usdaMacros(food: USDAFoodHit): { cal: number | null; p: number | null; f: number | null; c: number | null } {
  const nutrients = food.foodNutrients ?? [];
  const byId: Record<number, number> = {};
  for (const n of nutrients) {
    const id = n.nutrientId ?? n.nutrient?.id;
    const val = n.value ?? n.amount;
    if (typeof id === "number" && typeof val === "number") byId[id] = val;
  }
  return {
    cal: byId[1008] ?? null,
    p: byId[1003] ?? null,
    f: byId[1004] ?? null,
    c: byId[1005] ?? null,
  };
}

type Entry = { id: number; food_id: number; amount: number; sort_order: number; quantity?: number | null; measurement?: string | null; food: Food | null };
type Meal = { id: number; journal_day_id: number; name: string; sort_order: number; entries: Entry[] };
type MacroBoardDayStatus = {
  goals_configured: boolean;
  countable: boolean;
  finished: boolean;
  hit: boolean;
  miss_reasons: string[];
  tolerance_percent: number;
};
type DayData = {
  id: number;
  member_id: string;
  date: string;
  created_at: string;
  macros_finished_at?: string | null;
  board_macros?: MacroBoardDayStatus;
  meals: Meal[];
};
type Favorite = { id: number; name: string; items: { food_id: number; amount: number; food_name: string }[] };
type OFFSearchFood = { name: string; barcode: string; calories: number | null; protein_g: number | null; fat_g: number | null; carbs_g: number | null; fiber_g: number | null; serving_size: number | null; serving_size_unit: string | null; serving_description: string | null };

type SearchHit = { source: "usda"; data: USDAFoodHit } | { source: "off"; data: OFFSearchFood };

/** USDA foodPortions entry from GET food/{fdcId}. Used only for USDA foods to offer tbsp/tsp/cup. */
type USDAFoodPortion = { portionDescription?: string; amount?: number; gramWeight?: number };
/** Parsed tbsp/tsp/cup/fl oz portions: gramWeight is grams per 1 unit. USDA-only. */
type USDAVolumePortions = { tbsp?: { gramWeight: number }; tsp?: { gramWeight: number }; cup?: { gramWeight: number }; flOz?: { gramWeight: number } };

function parseUsdaVolumePortions(portions: USDAFoodPortion[] | null | undefined): USDAVolumePortions | null {
  if (!Array.isArray(portions) || portions.length === 0) return null;
  const out: USDAVolumePortions = {};
  for (const p of portions) {
    const desc = String(p.portionDescription ?? "").toLowerCase();
    const amount = typeof p.amount === "number" && p.amount > 0 ? p.amount : 1;
    const gw = typeof p.gramWeight === "number" && p.gramWeight > 0 ? p.gramWeight : null;
    if (gw == null) continue;
    const gramsPerUnit = gw / amount;
    if ((desc.includes("tablespoon") || desc.includes("tbsp")) && !out.tbsp) out.tbsp = { gramWeight: gramsPerUnit };
    if ((desc.includes("teaspoon") || desc.includes("tsp")) && !out.tsp) out.tsp = { gramWeight: gramsPerUnit };
    if (desc.includes("cup") && !out.cup) out.cup = { gramWeight: gramsPerUnit };
    if ((desc.includes("fluid ounce") || desc.includes("fl oz") || (desc.includes("ounce") && desc.includes("fluid"))) && !out.flOz) out.flOz = { gramWeight: gramsPerUnit };
  }
  return out.tbsp || out.tsp || out.cup || out.flOz ? out : null;
}

/** Exclude names that contain non-Latin scripts or look like French so we show English-only. */
function isLikelyEnglish(name: string): boolean {
  const s = String(name ?? "").trim();
  if (!s) return false;
  const nonLatin =
    /[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF\u0590-\u05FF]/u;
  if (nonLatin.test(s)) return false;
  const lower = s.toLowerCase();
  // French-only or strongly French words (word boundary) — exclude so we don't show French results. Avoid English overlaps (e.g. "sauce", "cream").
  const frenchWord =
    /\b(avec|pour|sans|dans|les\b|des\b|une\b|du\b|au\b|aux\b|ingrédients|matières|matieres|grasses|glucides|protéines|proteines|fromage|beurre)\b/i;
  if (frenchWord.test(lower)) return false;
  // "énergie" / "energie" in nutrition context is usually French
  if (/\b(énergie|energie)\b/i.test(lower)) return false;
  // French-style "X et Y" / "X ou Y" or "et/ou" with article is very common in French labels
  if (/\bet\b.*\bou\b/i.test(lower) || /\b(ou|et)\s+(le|la|les|un|une|des|du|de)\b/i.test(lower)) return false;
  return true;
}

/** Higher = better match. Used to sort merged results. */
function scoreRelevance(name: string, query: string): number {
  const n = String(name ?? "").toLowerCase().trim();
  const q = String(query ?? "").toLowerCase().trim();
  if (!q) return 50;
  if (n === q) return 100;
  if (n.startsWith(q)) return 85;
  const qWords = q.split(/\s+/).filter(Boolean);
  const allWordsInName = qWords.every((w) => n.includes(w));
  if (allWordsInName && qWords.length > 0) return 70;
  // Single-word query matching as whole word (e.g. "oreo" in "Nabisco Oreo Cookies") — boost above plain "includes" so branded products rank well
  if (qWords.length === 1 && qWords[0]) {
    const word = qWords[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wholeWordRe = new RegExp("\\b" + word + "\\b", "i");
    if (wholeWordRe.test(n)) return 86;
  }
  if (n.includes(q)) return 60;
  const someWords = qWords.filter((w) => n.includes(w)).length;
  return someWords / Math.max(1, qWords.length) * 40;
}

/** True when the hit has a weight or volume serving (e.g. 4.9 oz, 150 g, 15 ml). Prefer these over vague "1 serving" so results stay consistent across query typos. */
function hasConcreteServingSize(hit: SearchHit): boolean {
  if (hit.source === "usda") {
    const f = hit.data;
    const size = f.servingSize;
    const unit = f.servingSizeUnit;
    if (size == null || unit == null || size <= 0) return false;
    const type = getUnitType(unit);
    return type === "weight" || type === "volume";
  }
  const f = hit.data;
  const size = f.serving_size;
  const unit = f.serving_size_unit;
  if (size == null || unit == null || size <= 0) return false;
  const type = getUnitType(unit);
  return type === "weight" || type === "volume";
}

/** True when the hit has at least one non-zero macro (calories, protein, fat, or carbs). Exclude all-zero so we don't show useless results. */
function hasAnyMacros(hit: SearchHit): boolean {
  if (hit.source === "usda") {
    const m = usdaMacros(hit.data);
    const cal = m.cal ?? 0;
    const p = m.p ?? 0;
    const f = m.f ?? 0;
    const c = m.c ?? 0;
    return cal > 0 || p > 0 || f > 0 || c > 0;
  }
  const f = hit.data;
  const cal = f.calories ?? 0;
  const p = f.protein_g ?? 0;
  const fat = f.fat_g ?? 0;
  const c = f.carbs_g ?? 0;
  return cal > 0 || p > 0 || fat > 0 || c > 0;
}

/** Exclude entries that have P/F/C but no calories (incomplete data). */
function hasReasonableCalories(hit: SearchHit): boolean {
  if (hit.source === "usda") {
    const m = usdaMacros(hit.data);
    const cal = m.cal ?? 0;
    const p = m.p ?? 0;
    const f = m.f ?? 0;
    const c = m.c ?? 0;
    if (p > 0 || f > 0 || c > 0) return cal > 0;
    return true;
  }
  const f = hit.data;
  const cal = f.calories ?? 0;
  const p = f.protein_g ?? 0;
  const fat = f.fat_g ?? 0;
  const c = f.carbs_g ?? 0;
  if (p > 0 || fat > 0 || c > 0) return cal > 0;
  return true;
}

/** True when we would wrongly show per-100g as per-serving (volume serving, no density). Exclude these so we never show e.g. "133 cal for 15 ml". */
function wouldShowImpossiblePerServingCal(hit: SearchHit): boolean {
  if (hit.source === "usda") {
    const f = hit.data;
    const size = f.servingSize;
    const unit = f.servingSizeUnit;
    if (size == null || unit == null) return false;
    if (getUnitType(unit) !== "volume") return false;
    const grams = unitToGrams(size, unit);
    return grams == null;
  }
  const f = hit.data;
  const size = f.serving_size;
  const unit = f.serving_size_unit;
  if (size == null || unit == null) return false;
  if (getUnitType(unit) !== "volume") return false;
  const grams = unitToGrams(size, unit);
  return grams == null;
}

function entryMacros(e: Entry): { cal: number; p: number; f: number; c: number; fiber: number } {
  const f = e.food;
  if (!f) return { cal: 0, p: 0, f: 0, c: 0, fiber: 0 };
  const a = e.amount;
  return {
    cal: (f.calories ?? 0) * a,
    p: (f.protein_g ?? 0) * a,
    f: (f.fat_g ?? 0) * a,
    c: (f.carbs_g ?? 0) * a,
    fiber: (f.fiber_g ?? 0) * a,
  };
}

/** First-letter capitalization for display (e.g. "smuckers sugar free jelly" → "Smuckers Sugar Free Jelly"). */
function capitalizeWords(s: string): string {
  if (!s?.trim()) return s ?? "";
  return s
    .trim()
    .split(/\s+/)
    .map((word) => (word.length > 0 ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word))
    .join(" ");
}

/** Format measurement for diary display (e.g. "tbsp" → "tbsp", "servings" → "serving(s)"). */
function formatMeasurementLabel(measurement: string): string {
  const m = measurement.toLowerCase().trim().replace(/s$/, "");
  if (m === "serving") return "serving(s)";
  if (m === "tbsp" || m === "tablespoon") return "tbsp";
  if (m === "cup") return "cup(s)";
  if (m === "tsp" || m === "teaspoon") return "tsp";
  if (m === "g" || m === "gram") return "g";
  if (m === "oz" || m === "ounce") return "oz";
  return measurement;
}

function entryPortionLabel(e: Entry): string {
  if (e.quantity != null && e.quantity > 0 && e.measurement) {
    const q = e.quantity === Math.round(e.quantity) ? String(Math.round(e.quantity)) : String(e.quantity);
    return ` — ${q} ${formatMeasurementLabel(e.measurement)}`;
  }
  const f = e.food;
  if (!f) {
    const word = e.amount === 1 ? "serving" : "serving(s)";
    return ` × ${e.amount} ${word}`;
  }
  // AI/calculated foods: amount=1 with serving_description (e.g. "4 oz") — show that for display, unless it duplicates the name
  if (e.amount === 1 && f.serving_description?.trim()) {
    const desc = f.serving_description.trim();
    if (desc === (f.name?.trim() ?? "")) return ""; // Avoid redundant "X — X"
    return ` — ${desc}`;
  }
  // AI foods with no serving_description: name already includes portion (e.g. "2 tbsp"), skip "× 1 serving"
  if (e.amount === 1 && f.source === "gemini") return "";
  return formatPortionLabel(e.amount, f.serving_size ?? null, f.serving_size_unit ?? null);
}

function sumMacros(entries: Entry[]) {
  return entries.reduce(
    (acc, e) => {
      const m = entryMacros(e);
      acc.cal += m.cal;
      acc.p += m.p;
      acc.f += m.f;
      acc.c += m.c;
      acc.fiber += m.fiber;
      return acc;
    },
    { cal: 0, p: 0, f: 0, c: 0, fiber: 0 }
  );
}

/** Pono plate tracker: circular plate with colored "water" filling the ring from the bottom. Over goal = fill caps at 100%. */
function PonoPlateTracker({
  label,
  current,
  goal,
  unit,
  fillColorClass = "bg-brand-500",
}: {
  label: string;
  current: number;
  goal: number;
  unit: string;
  fillColorClass?: string;
}) {
  const hasGoal = goal > 0;
  const fillPct = hasGoal ? Math.min(100, (current / goal) * 100) : 0;

  return (
    <div className="flex flex-col items-center">
      <div className="flex justify-between w-full text-xs text-stone-500 mb-2">
        <span className="font-medium text-stone-600">{label}</span>
        <span>
          {unit === "cal" ? Math.round(current).toLocaleString() : Math.round(current)}
          {hasGoal ? ` / ${unit === "cal" ? Math.round(goal).toLocaleString() : Math.round(goal)}${unit}` : unit}
        </span>
      </div>
      <div className="relative w-full max-w-[120px] mx-auto" style={{ aspectRatio: "1" }}>
        <div
          className="absolute inset-0 rounded-full overflow-hidden"
          style={{
            maskImage: "radial-gradient(circle at center, transparent 8%, black 8%)",
            WebkitMaskImage: "radial-gradient(circle at center, transparent 8%, black 8%)",
          }}
        >
          <div className="absolute inset-0 bg-stone-900" />
          <div
            className={`absolute inset-x-0 bottom-0 transition-all duration-500 ${fillColorClass}`}
            style={{ height: `${fillPct}%` }}
          />
        </div>
        <div
          className="absolute inset-0 rounded-full bg-cover bg-center bg-no-repeat mix-blend-screen pointer-events-none"
          style={{ backgroundImage: "url(/pono-plate.png)" }}
          aria-hidden
        />
      </div>
    </div>
  );
}

export default function MemberMacrosDayPage() {
  const params = useParams();
  const router = useRouter();
  const tz = useAppTimezone();
  const date = params.date as string;
  const [day, setDay] = useState<DayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [addMealName, setAddMealName] = useState("");
  const [addingMeal, setAddingMeal] = useState(false);
  const [addFoodMealId, setAddFoodMealId] = useState<number | null>(null);
  const [foodSearch, setFoodSearch] = useState("");
  const [mergedSearchResults, setMergedSearchResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const searchQueryRef = useRef("");
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [selectedUsdaFood, setSelectedUsdaFood] = useState<USDAFoodHit | null>(null);
  /** USDA-only: tbsp/cup portion data from full food details (foodPortions). Used for measurement options and portion_grams. */
  const [selectedUsdaPortions, setSelectedUsdaPortions] = useState<USDAVolumePortions | null>(null);
  const [selectedOffFood, setSelectedOffFood] = useState<OFFSearchFood | null>(null);
  const [selectedFavoriteId, setSelectedFavoriteId] = useState<number | null>(null);
  const [addAmount, setAddAmount] = useState("1");
  const [addMeasurement, setAddMeasurement] = useState<string>("servings");
  const [addingEntry, setAddingEntry] = useState(false);
  const [editEntryId, setEditEntryId] = useState<number | null>(null);
  const [editQuantity, setEditQuantity] = useState("");
  const [editMeasurement, setEditMeasurement] = useState("servings");
  const [savingFavorite, setSavingFavorite] = useState(false);
  const [saveFavName, setSaveFavName] = useState("");
  const [saveFavFromEntry, setSaveFavFromEntry] = useState<{ food_id: number; amount: number } | null>(null);
  const [saveFavFromMealId, setSaveFavFromMealId] = useState<number | null>(null);
  const [deletingDay, setDeletingDay] = useState(false);
  const [finishSaving, setFinishSaving] = useState(false);
  const [aiFood, setAiFood] = useState("");
  const [aiCalculating, setAiCalculating] = useState(false);
  const [aiResult, setAiResult] = useState<{ calories: number; protein_g: number; fat_g: number; carbs_g: number } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<Array<{ food: string; calories: number; protein_g: number; fat_g: number; carbs_g: number }>>([]);
  const [aiSuggestionsLoading, setAiSuggestionsLoading] = useState(false);
  const [addingAiEntry, setAddingAiEntry] = useState(false);
  const [goals, setGoals] = useState<{ calories_goal: number | null; protein_pct: number | null; fat_pct: number | null; carbs_pct: number | null; fiber_goal: number | null }>({ calories_goal: null, protein_pct: null, fat_pct: null, carbs_pct: null, fiber_goal: null });
  const [shareEmail, setShareEmail] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareResult, setShareResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [weighIn, setWeighIn] = useState<number | null>(null);
  const [weighInEditing, setWeighInEditing] = useState(false);
  const [weighInDraft, setWeighInDraft] = useState("");
  const [weighInSaving, setWeighInSaving] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [barcodeLookupLoading, setBarcodeLookupLoading] = useState(false);
  const [barcodeNotFound, setBarcodeNotFound] = useState(false);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [selectedDbFood, setSelectedDbFood] = useState<Food | null>(null);
  const [barcodeResultPending, setBarcodeResultPending] = useState<OFFSearchFood | null>(null);
  const [favoritesSearch, setFavoritesSearch] = useState("");
  const [addFoodFavoritesSearch, setAddFoodFavoritesSearch] = useState("");
  const [addingFavoriteToMeal, setAddingFavoriteToMeal] = useState<{ favId: number; mealId: number } | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const addingAiEntryRef = useRef(false);
  const createDayAttemptRef = useRef(false);

  const fetchDay = useCallback(() => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    setLoading(true);
    fetch(`/api/member/journal/days/${date}`)
      .then((res) => {
        if (res.status === 401) router.replace("/login");
        if (res.status === 404) return null;
        return res.ok ? res.json() : null;
      })
      .then((data) => {
        if (data) {
          createDayAttemptRef.current = false;
          setDay(data);
        } else if (!createDayAttemptRef.current) {
          createDayAttemptRef.current = true;
          fetch(`/api/member/journal/days`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ date }),
          }).then((r) => {
            if (r.ok) fetchDay();
            else setDay(null);
          });
        } else {
          setDay(null);
        }
      })
      .catch(() => setDay(null))
      .finally(() => setLoading(false));
  }, [date, router]);

  useEffect(() => {
    createDayAttemptRef.current = false;
  }, [date]);

  useEffect(() => {
    fetchDay();
  }, [fetchDay]);

  const pathname = usePathname();
  useEffect(() => {
    setAddFoodMealId(null);
    setBarcodeResultPending(null);
    setShowCameraScanner(false);
    setSaveFavFromEntry(null);
    setSaveFavFromMealId(null);
  }, [pathname]);

  useEffect(() => {
    fetch("/api/member/macro-goals")
      .then((r) => (r.ok ? r.json() : null))
      .then((g) => g && setGoals(g))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    fetch(`/api/member/weigh-ins?date=${date}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { weight: number | null } | null) => setWeighIn(data?.weight ?? null))
      .catch(() => setWeighIn(null));
  }, [date]);

  useEffect(() => {
    if (addFoodMealId != null) {
      fetch("/api/member/favorites")
        .then((r) => (r.ok ? r.json() : []))
        .then((list: Favorite[]) => setFavorites(Array.isArray(list) ? list : []))
        .catch(() => setFavorites([]));
      const t = setTimeout(() => barcodeInputRef.current?.focus(), 100);
      return () => clearTimeout(t);
    }
  }, [addFoodMealId]);

  // Debounced AI macros suggest (cached results) — minimizes API spend
  useEffect(() => {
    const q = aiFood.trim();
    if (q.length < 2 || aiResult != null) {
      setAiSuggestions([]);
      return;
    }
    const t = setTimeout(() => {
      setAiSuggestionsLoading(true);
      fetch(`/api/ai/macros-suggest?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((list: Array<{ food: string; calories: number; protein_g: number; fat_g: number; carbs_g: number }>) =>
          setAiSuggestions(Array.isArray(list) ? list : [])
        )
        .catch(() => setAiSuggestions([]))
        .finally(() => setAiSuggestionsLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [aiFood, aiResult]);

  // Fetch favorites for My Favorites card when day is loaded
  useEffect(() => {
    if (day != null) {
      fetch("/api/member/favorites")
        .then((r) => (r.ok ? r.json() : []))
        .then((list: Favorite[]) => setFavorites(Array.isArray(list) ? list : []))
        .catch(() => setFavorites([]));
    }
  }, [day]);

  /** Merge USDA + OFF lists, filter, score, sort. Used so we can show results as each source arrives. */
  function mergeAndSortHits(usdaList: USDAFoodHit[], offList: OFFSearchFood[], query: string): SearchHit[] {
    const usdaFiltered = usdaList.filter((f) => {
      const d = (f.description ?? "").trim();
      if (!d || d.toLowerCase() === "unknown" || d.toLowerCase() === "unknown food") return false;
      return isLikelyEnglish(d);
    });
    const offFiltered = offList.filter((f) => {
      const n = (f.name ?? "").trim();
      if (!n) return false;
      const nLower = n.toLowerCase();
      if (nLower === "unknown product" || nLower === "unknown products") return false;
      if (nLower.startsWith("unknown product ") || nLower.startsWith("unknown products ")) return false;
      if (!isLikelyEnglish(n)) return false;
      return true;
    });
    const usdaHits: SearchHit[] = usdaFiltered.map((data) => ({ source: "usda", data }));
    const offHits: SearchHit[] = offFiltered.map((data) => ({ source: "off", data }));
    const safeHits = [...usdaHits, ...offHits]
      .filter((hit) => hasAnyMacros(hit))
      .filter((hit) => hasReasonableCalories(hit))
      .filter((hit) => !wouldShowImpossiblePerServingCal(hit));
    const scored = safeHits.map((hit) => {
      const name = hit.source === "usda" ? (hit.data.description ?? "") : hit.data.name;
      const relevance = scoreRelevance(name, query);
      const dataQualityBonus = hasConcreteServingSize(hit) ? 15 : 0;
      return { hit, score: relevance + dataQualityBonus };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.hit);
  }

  useEffect(() => {
    const q = foodSearch.trim();
    if (!q) {
      setMergedSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      searchQueryRef.current = q;
      // Fire both in parallel; show results as each returns so we're not blocked on the slower API
      fetch(`/api/foods/search-usda?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : {}))
        .then((d: { foods?: USDAFoodHit[] }) => Array.isArray(d.foods) ? d.foods : [])
        .then((usdaList) => {
          if (searchQueryRef.current !== q) return;
          setMergedSearchResults((prev) => {
            const offSoFar = prev.filter((h): h is { source: "off"; data: OFFSearchFood } => h.source === "off").map((h) => h.data);
            return mergeAndSortHits(usdaList, offSoFar, q);
          });
        })
        .catch(() => { if (searchQueryRef.current === q) setMergedSearchResults((prev) => prev); })
        .finally(() => { if (searchQueryRef.current === q) setSearching(false); });

      fetch(`/api/foods/search-off?q=${encodeURIComponent(q)}&page_size=20`)
        .then((r) => (r.ok ? r.json() : {}))
        .then((d: { foods?: OFFSearchFood[] }) => Array.isArray(d.foods) ? d.foods : [])
        .then((offList) => {
          if (searchQueryRef.current !== q) return;
          setMergedSearchResults((prev) => {
            const usdaSoFar = prev.filter((h): h is { source: "usda"; data: USDAFoodHit } => h.source === "usda").map((h) => h.data);
            return mergeAndSortHits(usdaSoFar, offList, q);
          });
        })
        .catch(() => { if (searchQueryRef.current === q) setMergedSearchResults((prev) => prev); })
        .finally(() => { if (searchQueryRef.current === q) setSearching(false); });
    }, 400);
    return () => clearTimeout(t);
  }, [foodSearch]);

  async function handleAddMeal() {
    const name = addMealName.trim() || "Meal";
    setAddingMeal(true);
    try {
      const res = await fetch(`/api/member/journal/days/${date}/meals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        setAddMealName("");
        fetchDay();
      }
    } finally {
      setAddingMeal(false);
    }
  }

  async function handleShareDay() {
    const email = shareEmail.trim().toLowerCase();
    if (!email) return;
    setShareResult(null);
    setSharing(true);
    try {
      const res = await fetch("/api/member/journal/send-to-member", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipient_email: email, date }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setShareResult({ ok: true, message: (data as { message?: string }).message });
        setShareEmail("");
        setShowShare(false);
      } else {
        setShareResult({ ok: false, message: (data as { error?: string }).error ?? "Failed to share" });
      }
    } catch {
      setShareResult({ ok: false, message: "Something went wrong." });
    } finally {
      setSharing(false);
    }
  }

  async function handleBarcodeLookup() {
    const code = barcodeInput.trim();
    if (!code) return;
    setBarcodeNotFound(false);
    setBarcodeLookupLoading(true);
    try {
      const res = await fetchWithTimeout(`/api/foods/off-product?barcode=${encodeURIComponent(code)}`);
      if (res.ok) {
        const data = (await res.json()) as OFFSearchFood;
        setBarcodeResultPending(data);
        setSelectedOffFood(null);
        setSelectedDbFood(null);
        setSelectedUsdaFood(null);
        setSelectedFavoriteId(null);
        setBarcodeInput("");
      } else {
        setSelectedOffFood(null);
        setSelectedDbFood(null);
        setBarcodeNotFound(true);
      }
    } catch {
      setBarcodeNotFound(true);
      setSelectedOffFood(null);
      setSelectedDbFood(null);
    } finally {
      setBarcodeLookupLoading(false);
    }
  }

  async function handleBarcodeScannedFromCamera(barcode: string) {
    setBarcodeNotFound(false);
    setBarcodeLookupLoading(true);
    try {
      const res = await fetchWithTimeout(`/api/foods/off-product?barcode=${encodeURIComponent(barcode)}`);
      if (res.ok) {
        const data = (await res.json()) as OFFSearchFood;
        setBarcodeResultPending(data);
        setSelectedOffFood(null);
        setSelectedDbFood(null);
        setSelectedUsdaFood(null);
        setShowCameraScanner(false);
      } else {
        setSelectedOffFood(null);
        setSelectedDbFood(null);
        setBarcodeNotFound(true);
      }
    } catch {
      setBarcodeNotFound(true);
      setSelectedOffFood(null);
      setSelectedDbFood(null);
    } finally {
      setBarcodeLookupLoading(false);
    }
  }

  async function handleAddEntry() {
    if (addFoodMealId == null) return;
    const meal = day?.meals.find((m) => m.id === addFoodMealId);
    if (!meal) return;
    setAddingEntry(true);
    try {
      if (selectedFavoriteId != null) {
        const res = await fetchWithTimeout(`/api/member/journal/meals/${addFoodMealId}/entries`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ favorite_id: selectedFavoriteId }),
        });
        if (res.ok) {
          setAddFoodMealId(null);
          setSelectedUsdaFood(null);
          setSelectedFavoriteId(null);
          setSelectedDbFood(null);
          setFoodSearch("");
          setAddAmount("1");
          fetchDay();
        } else {
          const err = await res.json().catch(() => ({}));
          alert((err as { error?: string }).error ?? "Failed to add food. Please try again.");
        }
        return;
      }
      if (selectedDbFood != null) {
        const num = parseFloat(addAmount) || 0;
        if (num <= 0) {
          setAddingEntry(false);
          return;
        }
        const entryRes = await fetchWithTimeout(`/api/member/journal/meals/${addFoodMealId}/entries`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ food_id: selectedDbFood.id, quantity: num, measurement: addMeasurement }),
        });
        if (entryRes.ok) {
          setAddFoodMealId(null);
          setSelectedUsdaFood(null);
          setSelectedOffFood(null);
          setSelectedDbFood(null);
          setSelectedFavoriteId(null);
          setFoodSearch("");
          setAddAmount("1");
          setAddMeasurement("servings");
          fetchDay();
        } else {
          const err = await entryRes.json().catch(() => ({}));
          alert((err as { error?: string }).error ?? "Failed to add food. Please try again.");
        }
        return;
      }
      if (selectedUsdaFood != null) {
        // Get full details so we save complete nutrients (search often returns abridged)
        let usdaFood: USDAFoodHit = selectedUsdaFood;
        let portionsFromFetch: USDAVolumePortions | null = null;
        const fetchRes = await fetchWithTimeout(`/api/foods/fetch-usda?fdcId=${selectedUsdaFood.fdcId}`);
        if (fetchRes.ok) {
          const full = await fetchRes.json() as { fdcId?: number; foodPortions?: USDAFoodPortion[] };
          if (full?.fdcId != null) usdaFood = full as USDAFoodHit;
          portionsFromFetch = full?.foodPortions ? parseUsdaVolumePortions(full.foodPortions) : null;
        }
        // Use portion data from this fetch first (Survey/FNDDS often don't set selectedUsdaPortions on click)
        const portions = portionsFromFetch ?? selectedUsdaPortions;
        // Send gram weight for one serving so save-from-usda can scale nutrients correctly (fixes Survey/FNDDS "1 serving" and volume servings)
        let servingGrams: number | undefined;
        if (portions && usdaFood.servingSize != null && usdaFood.servingSizeUnit != null) {
          const u = String(usdaFood.servingSizeUnit).toLowerCase().replace(/s$/, "");
          const portion =
            (u === "tbsp" || u === "tablespoon") && portions.tbsp ? portions.tbsp
              : (u === "tsp" || u === "teaspoon") && portions.tsp ? portions.tsp
              : u === "cup" && portions.cup ? portions.cup
              : (u === "fl oz" || u === "fluid ounce") && portions.flOz ? portions.flOz
              : null;
          if (portion && "gramWeight" in portion) {
            servingGrams = usdaFood.servingSize * portion.gramWeight;
          } else if (getUnitType(usdaFood.servingSizeUnit) === "serving") {
            // Survey/FNDDS often use "1 serving" with nutrients per 100g — use tbsp as reference when we have it so we store per-tbsp
            const ref = portions.tbsp ?? portions.tsp ?? portions.cup ?? portions.flOz;
            if (ref && "gramWeight" in ref) servingGrams = usdaFood.servingSize * ref.gramWeight;
          }
        }
        // No foodPortions from API (common for Survey/FNDDS) — assume 1 serving ≈ 1 tbsp (21g) so we don't store 304 cal "per serving"
        if (servingGrams == null && usdaFood.servingSize === 1 && usdaFood.servingSizeUnit != null && getUnitType(usdaFood.servingSizeUnit) === "serving") {
          servingGrams = 21;
        }
        const saveBody = servingGrams != null ? { ...usdaFood, serving_grams: servingGrams } : usdaFood;
        const saveRes = await fetchWithTimeout("/api/foods/save-from-usda", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(saveBody),
        });
        if (!saveRes.ok) {
          const err = await saveRes.json().catch(() => ({}));
          alert((err as { error?: string }).error ?? "Failed to save food. Please try again.");
          return;
        }
        const { id: foodId } = await saveRes.json() as { id: number };
        const num = parseFloat(addAmount) || 0;
        if (num <= 0) {
          setAddingEntry(false);
          return;
        }
        const volKey = addMeasurement === "fl oz" ? "flOz" : addMeasurement;
        const portionsForEntry = portions ?? selectedUsdaPortions;
        const usdaPortion = (addMeasurement === "tbsp" || addMeasurement === "tsp" || addMeasurement === "cup" || addMeasurement === "fl oz") && portionsForEntry?.[volKey as keyof typeof portionsForEntry];
        const entryBody = usdaPortion && "gramWeight" in usdaPortion
          ? { food_id: foodId, portion_grams: num * usdaPortion.gramWeight, quantity: num, measurement: addMeasurement }
          : { food_id: foodId, quantity: num, measurement: addMeasurement };
        const entryRes = await fetchWithTimeout(`/api/member/journal/meals/${addFoodMealId}/entries`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entryBody),
        });
        if (entryRes.ok) {
          setAddFoodMealId(null);
          setSelectedUsdaFood(null);
          setSelectedUsdaPortions(null);
          setSelectedFavoriteId(null);
          setSelectedOffFood(null);
          setFoodSearch("");
          setAddAmount("1");
          setAddMeasurement("servings");
          fetchDay();
        } else {
          const err = await entryRes.json().catch(() => ({}));
          alert((err as { error?: string }).error ?? "Failed to add food. Please try again.");
        }
        return;
      }
      if (selectedOffFood != null) {
        const saveRes = await fetchWithTimeout("/api/foods/save-from-off", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ barcode: selectedOffFood.barcode }),
        });
        if (!saveRes.ok) {
          const err = await saveRes.json().catch(() => ({}));
          alert(err.error ?? "Failed to save product");
          setAddingEntry(false);
          return;
        }
        const { id: foodId } = await saveRes.json() as { id: number };
        const num = parseFloat(addAmount) || 0;
        if (num <= 0) {
          setAddingEntry(false);
          return;
        }
        const entryRes = await fetchWithTimeout(`/api/member/journal/meals/${addFoodMealId}/entries`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ food_id: foodId, quantity: num, measurement: addMeasurement }),
        });
        if (entryRes.ok) {
          setAddFoodMealId(null);
          setSelectedUsdaFood(null);
          setSelectedOffFood(null);
          setSelectedFavoriteId(null);
          setFoodSearch("");
          setAddAmount("1");
          setAddMeasurement("servings");
          fetchDay();
        } else {
          const err = await entryRes.json().catch(() => ({}));
          alert((err as { error?: string }).error ?? "Failed to add food. Please try again.");
        }
        return;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAbort = msg.includes("abort") || err instanceof DOMException;
      alert(isAbort ? "Request timed out. Please check your connection and try again." : `Something went wrong: ${msg}`);
    } finally {
      setAddingEntry(false);
    }
  }

  function openAddFood(mealId: number) {
    setAddFoodMealId(mealId);
    setSelectedUsdaFood(null);
    setSelectedUsdaPortions(null);
    setSelectedOffFood(null);
    setSelectedFavoriteId(null);
    setSelectedDbFood(null);
    setFoodSearch("");
    setBarcodeInput("");
    setBarcodeNotFound(false);
    setBarcodeResultPending(null);
    setShowCameraScanner(false);
    setAddFoodFavoritesSearch("");
    setAddAmount("1");
    setAddMeasurement("servings");
    setMergedSearchResults([]);
    setAiFood("");
    setAiResult(null);
    setAiError(null);
  }

  async function handleAiCalculate() {
    const food = aiFood.trim();
    if (!food) {
      setAiError("Enter a food or meal");
      return;
    }
    setAiError(null);
    setAiResult(null);
    setAiCalculating(true);
    try {
      const res = await fetch("/api/ai/calculate-macros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ food, portionValue: 1, portionUnit: "" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAiError((data.error as string) ?? "Failed to get macros");
        return;
      }
      setAiResult({
        calories: Number(data.calories) || 0,
        protein_g: Number(data.protein_g) || 0,
        fat_g: Number(data.fat_g) || 0,
        carbs_g: Number(data.carbs_g) || 0,
      });
    } finally {
      setAiCalculating(false);
    }
  }

  async function handleAddAiEntry() {
    if (addFoodMealId == null || !aiResult) return;
    if (addingAiEntryRef.current) return; // Prevent double-add
    const meal = day?.meals.find((m) => m.id === addFoodMealId);
    if (!meal) return;
    const foodName = aiFood.trim() || "AI food";
    addingAiEntryRef.current = true;
    setAddingAiEntry(true);
    try {
      const createRes = await fetchWithTimeout("/api/foods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: foodName,
          calories: aiResult.calories,
          protein_g: aiResult.protein_g,
          fat_g: aiResult.fat_g,
          carbs_g: aiResult.carbs_g,
          serving_description: null, // Name already includes portion (e.g. "2 tbsp"); avoid redundant display
          source: "gemini",
        }),
      });
      if (!createRes.ok) {
        const err = await createRes.json().catch(() => ({}));
        alert((err.error as string) ?? "Failed to create food");
        return;
      }
      const { id: foodId } = (await createRes.json()) as { id: number };
      // AI result is already the total for the full portion (e.g. 4 oz = 136 cal). Store amount 1 so we don't double-multiply.
      const entryRes = await fetchWithTimeout(`/api/member/journal/meals/${addFoodMealId}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          food_id: foodId,
          amount: 1,
        }),
      });
      if (entryRes.ok) {
        setAddFoodMealId(null);
        setAiResult(null);
        setAiFood("");
        setAiError(null);
        fetchDay();
      } else {
        const err = await entryRes.json().catch(() => ({}));
        alert((err as { error?: string }).error ?? "Failed to add to meal");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAbort = msg.includes("abort") || err instanceof DOMException;
      alert(isAbort ? "Request timed out. Please check your connection and try again." : `Something went wrong: ${msg}`);
    } finally {
      addingAiEntryRef.current = false;
      setAddingAiEntry(false);
    }
  }

  /** Unit type for the currently selected food (USDA, OFF, DB barcode, or favorite). */
  const addFoodUnitType = selectedUsdaFood != null
    ? getUnitType(selectedUsdaFood.servingSizeUnit)
    : selectedOffFood != null
      ? getUnitType(selectedOffFood.serving_size_unit)
      : selectedDbFood != null
        ? getUnitType(selectedDbFood.serving_size_unit ?? null)
        : selectedFavoriteId != null
          ? "serving"
          : null;
  /** Measurement options: for serving-type use slice/slices etc. when from USDA/OFF; otherwise fixed list. USDA-only: add tbsp/cup when we have portion data. */
  const addFoodMeasurementOptions = (() => {
    if (addFoodUnitType == null) return [];
    const base =
      addFoodUnitType === "serving" && (selectedUsdaFood?.servingSizeUnit ?? selectedOffFood?.serving_size_unit ?? selectedDbFood?.serving_size_unit)
        ? getServingMeasurementOptions(selectedUsdaFood?.servingSizeUnit ?? selectedOffFood?.serving_size_unit ?? selectedDbFood?.serving_size_unit ?? null)
        : MEASUREMENT_OPTIONS[addFoodUnitType];
    if (!selectedUsdaFood || !selectedUsdaPortions) return base;
    const extra: { value: string; label: string }[] = [];
    if (selectedUsdaPortions.tsp) extra.push({ value: "tsp", label: "teaspoon(s)" });
    if (selectedUsdaPortions.tbsp) extra.push({ value: "tbsp", label: "tablespoon(s)" });
    if (selectedUsdaPortions.cup) extra.push({ value: "cup", label: "cup(s)" });
    if (selectedUsdaPortions.flOz) extra.push({ value: "fl oz", label: "fl oz" });
    return [...base, ...extra];
  })();

  // Keep addMeasurement in sync with selected food's unit type
  useEffect(() => {
    if (addFoodMeasurementOptions.length === 0) return;
    const valid = addFoodMeasurementOptions.some((o) => o.value === addMeasurement);
    if (!valid) setAddMeasurement(addFoodMeasurementOptions[0].value);
  }, [addFoodUnitType, addFoodMeasurementOptions, addMeasurement]);

  async function handleSaveFavorite() {
    const name = saveFavName.trim();
    if (!name) return;
    setSavingFavorite(true);
    try {
      let body: { name: string; food_id?: number; amount?: number; meal_id?: number };
      if (saveFavFromEntry) {
        body = { name, food_id: saveFavFromEntry.food_id, amount: saveFavFromEntry.amount };
      } else if (saveFavFromMealId != null) {
        body = { name, meal_id: saveFavFromMealId };
      } else {
        setSavingFavorite(false);
        return;
      }
      const res = await fetch("/api/member/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setSaveFavName("");
        setSaveFavFromEntry(null);
        setSaveFavFromMealId(null);
        setFavorites((prev) => [...prev, { id: data.id ?? 0, name, items: data.items ?? [] }]);
      }
    } finally {
      setSavingFavorite(false);
    }
  }

  async function handleUpdateEntryAmount(entryId: number) {
    const quantity = parseFloat(editQuantity);
    if (Number.isNaN(quantity) || quantity <= 0) return;
    const res = await fetch(`/api/member/journal/entries/${entryId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity, measurement: editMeasurement }),
    });
    if (res.ok) {
      setEditEntryId(null);
      fetchDay();
    }
  }

  function startEditEntry(e: Entry) {
    const f = e.food;
    const { quantity, measurement } = entryEditUnits(
      e.amount,
      e.quantity,
      e.measurement,
      f?.serving_size ?? null,
      f?.serving_size_unit ?? null,
      f?.serving_description ?? null,
      f?.source
    );
    setEditEntryId(e.id);
    setEditQuantity(formatEditQuantityInput(quantity, measurement));
    setEditMeasurement(measurement);
  }

  async function handleDeleteEntry(entryId: number) {
    if (!confirm("Remove this food from the meal?")) return;
    const res = await fetch(`/api/member/journal/entries/${entryId}`, { method: "DELETE" });
    if (res.ok) fetchDay();
  }

  async function handleEditMeal(mealId: number, newName: string) {
    const res = await fetch(`/api/member/journal/meals/${mealId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName.trim() || "Meal" }),
    });
    if (res.ok) fetchDay();
  }

  async function handleDeleteMeal(mealId: number) {
    if (!confirm("Delete this meal and all its foods?")) return;
    const res = await fetch(`/api/member/journal/meals/${mealId}`, { method: "DELETE" });
    if (res.ok) fetchDay();
  }

  async function handleDeleteDay() {
    if (!confirm("Delete this entire day's journal? This cannot be undone.")) return;
    setDeletingDay(true);
    try {
      const res = await fetch(`/api/member/journal/days/${date}`, { method: "DELETE" });
      if (res.ok) pushWithHardFallback(router, "/member/macros");
    } finally {
      setDeletingDay(false);
    }
  }

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <p className="text-stone-500">Invalid date.</p>
        <Link href="/member/macros" className="text-brand-600 underline text-sm mt-2 inline-block">← My Macros</Link>
      </div>
    );
  }

  if (loading && !day) return <div className="p-8 text-center text-stone-500">Loading…</div>;

  const dateLabel = formatDateForDisplay(date, tz);
  const today = todayInAppTz(tz);
  const isToday = date === today;
  const dayTotal = day ? sumMacros(day.meals.flatMap((m) => m.entries)) : { cal: 0, p: 0, f: 0, c: 0, fiber: 0 };
  const board = day?.board_macros;

  async function setMacroLogFinished(finish: boolean) {
    setFinishSaving(true);
    try {
      const res = await fetch(`/api/member/journal/days/${date}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ finish }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(typeof json.error === "string" ? json.error : "Could not update day");
        return;
      }
      setDay((prev) =>
        prev
          ? {
              ...prev,
              macros_finished_at: json.macros_finished_at ?? null,
              board_macros: json.board_macros ?? prev.board_macros,
            }
          : prev
      );
    } finally {
      setFinishSaving(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto p-6">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-stone-800">Daily Food Journal</h1>
          <p className="text-stone-500 text-sm">{dateLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          {day && day.meals.length > 0 && (
            <>
              {!showShare ? (
                <button
                  type="button"
                  onClick={() => { setShowShare(true); setShareResult(null); }}
                  className="text-brand-600 hover:underline text-sm font-medium"
                >
                  Share this day
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="email"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="Member's email"
                    className="px-3 py-1.5 rounded-lg border border-stone-200 text-sm w-44"
                    onKeyDown={(e) => e.key === "Enter" && handleShareDay()}
                  />
                  <button
                    type="button"
                    onClick={handleShareDay}
                    disabled={sharing}
                    className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
                  >
                    {sharing ? "Sending…" : "Send"}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowShare(false); setShareEmail(""); setShareResult(null); }}
                    className="text-stone-500 hover:text-stone-700 text-sm"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {shareResult && (
                <span className={`text-sm ${shareResult.ok ? "text-stone-600" : "text-red-600"}`}>
                  {shareResult.ok ? shareResult.message : shareResult.message}
                </span>
              )}
            </>
          )}
          <Link href="/member/macros" className="text-brand-600 hover:underline text-sm">← My Macros</Link>
        </div>
      </div>

      {/* CTA: Book session with Exercise Physiologist */}
      <div className="mb-6 p-3 rounded-xl border border-brand-200 bg-brand-50 flex flex-wrap items-center justify-between gap-2">
        <p className="text-stone-700 text-sm">
          <span className="font-medium">Need help setting or hitting a goal?</span>{" "}
          <span className="text-stone-600">Book a session with our Exercise Physiologist.</span>
        </p>
        <Link href="/member/book-pt" className="shrink-0 px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700">
          Book a session →
        </Link>
      </div>

      {/* Daily Weigh-In — show after save unless Edit or Clear */}
      <div className="mb-6 p-4 rounded-xl border border-stone-200 bg-white">
        <h3 className="font-semibold text-stone-800 mb-2">Daily Weigh-In</h3>
        {weighIn != null && !weighInEditing ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-stone-700"><span className="font-medium text-stone-600">Weight:</span> {weighIn} lbs</span>
            <button type="button" onClick={() => { setWeighInDraft(String(weighIn)); setWeighInEditing(true); }} className="text-sm text-brand-600 hover:underline font-medium">
              Edit
            </button>
            <button
              type="button"
              onClick={() => {
                setWeighInSaving(true);
                fetch("/api/member/weigh-ins", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ date, weight: null }),
                })
                  .then((r) => { if (r.ok) setWeighIn(null); setWeighInEditing(false); setWeighInDraft(""); })
                  .finally(() => setWeighInSaving(false));
              }}
              disabled={weighInSaving}
              className="text-sm text-stone-500 hover:text-stone-700"
            >
              Clear
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              step="0.1"
              min="0"
              value={weighInDraft}
              onChange={(e) => setWeighInDraft(e.target.value)}
              placeholder="Weight (lbs)"
              className="px-3 py-2 rounded-lg border border-stone-200 text-sm w-28"
            />
            <span className="text-stone-500 text-sm">lbs</span>
            <button
              type="button"
              onClick={() => {
                const w = weighInDraft.trim() ? parseFloat(weighInDraft) : null;
                if (w == null || Number.isNaN(w) || w <= 0) return;
                setWeighInSaving(true);
                fetch("/api/member/weigh-ins", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ date, weight: w }),
                })
                  .then((r) => {
                    if (r.ok) {
                      setWeighIn(w);
                      setWeighInEditing(false);
                      setWeighInDraft("");
                    }
                  })
                  .finally(() => setWeighInSaving(false));
              }}
              disabled={weighInSaving || !weighInDraft.trim()}
              className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
            >
              {weighInSaving ? "Saving…" : "Save"}
            </button>
            {weighInEditing && (
              <button type="button" onClick={() => { setWeighInEditing(false); setWeighInDraft(""); }} className="px-4 py-2 rounded-lg border border-stone-200 text-stone-600 text-sm hover:bg-stone-50">
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {!day ? (
        <p className="text-stone-500">Creating your journal…</p>
      ) : (
        <>
          {/* Add Meal / Snack */}
          <div className="mb-6 p-4 rounded-xl border border-stone-200 bg-stone-50 flex flex-wrap gap-2 items-center">
            <input
              type="text"
              value={addMealName}
              onChange={(e) => setAddMealName(e.target.value)}
              placeholder="e.g. Breakfast, Lunch, Snack"
              className="px-3 py-2 rounded-lg border border-stone-200 flex-1 min-w-[140px]"
            />
            <button
              type="button"
              onClick={handleAddMeal}
              disabled={addingMeal}
              className="px-4 py-2 rounded-lg bg-brand-600 text-white font-medium hover:bg-brand-700 disabled:opacity-50"
            >
              {addingMeal ? "Adding…" : "Add Meal / Snack"}
            </button>
          </div>

          {/* Meals */}
          <div className="space-y-6 mb-8">
            {day.meals.map((meal) => {
              const mealMacros = sumMacros(meal.entries);
              return (
                <div key={meal.id} className="p-4 rounded-xl border border-stone-200 bg-white">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="font-semibold text-stone-800">{meal.name}</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => { setSaveFavFromMealId(meal.id); setSaveFavFromEntry(null); setSaveFavName(meal.name); }}
                        className="text-sm font-medium text-brand-600 hover:underline"
                      >
                        Save to Favorites
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const n = prompt("Rename meal", meal.name);
                          if (n != null) handleEditMeal(meal.id, n);
                        }}
                        className="text-sm font-medium text-stone-500 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMeal(meal.id)}
                        className="text-sm font-medium text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <ul className="space-y-2 text-sm text-stone-600">
                    {meal.entries.map((e) => {
                      const entryName = capitalizeWords(e.food?.name ?? "") || "—";
                      const macrosText = (() => {
                        const m = entryMacros(e);
                        return `${Math.round(m.cal)} cal · P ${m.p.toFixed(0)}g · F ${m.f.toFixed(0)}g · C ${m.c.toFixed(0)}g${m.fiber > 0 ? ` · Fiber ${m.fiber.toFixed(0)}g` : ""}`;
                      })();
                      const isEditing = editEntryId === e.id;

                      return (
                        <li key={e.id} className="flex flex-col gap-1.5">
                          {isEditing ? (
                            <div className="flex flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="number"
                                  step={getEditStepForMeasurement(editMeasurement)}
                                  min={getEditStepForMeasurement(editMeasurement)}
                                  value={editQuantity}
                                  onChange={(ev) => setEditQuantity(ev.target.value)}
                                  className="w-24 px-2 py-1 border rounded"
                                />
                                <span className="text-sm text-stone-600">{formatMeasurementLabel(editMeasurement)}</span>
                                <button type="button" onClick={() => handleUpdateEntryAmount(e.id)} className="text-brand-600 text-sm font-medium">
                                  Save
                                </button>
                                <button type="button" onClick={() => setEditEntryId(null)} className="text-stone-400 text-sm">
                                  Cancel
                                </button>
                              </div>
                              {e.amount === 1 && e.food?.serving_description?.trim() && (
                                <span className="text-xs text-stone-400">
                                  1 = full portion ({e.food.serving_description.trim()}). Use 2 only to add another same portion.
                                </span>
                              )}
                            </div>
                          ) : null}
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                            <span>
                              {entryName}
                              {entryPortionLabel(e)}
                            </span>
                            <span className="text-stone-400 text-xs">{macrosText}</span>
                            {!isEditing ? (
                              <span className="flex gap-1 w-full sm:w-auto sm:ml-auto">
                                <button
                                  type="button"
                                  onClick={() => startEditEntry(e)}
                                  className="text-stone-500 hover:underline text-sm font-medium"
                                >
                                  Edit
                                </button>
                                <button type="button" onClick={() => handleDeleteEntry(e.id)} className="text-red-500 hover:underline text-sm font-medium">
                                  Delete
                                </button>
                                {e.food && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSaveFavFromEntry({ food_id: e.food!.id, amount: e.amount });
                                      setSaveFavName(e.food!.name);
                                    }}
                                    className="text-brand-600 hover:underline text-sm font-medium"
                                  >
                                    Save to Favorites
                                  </button>
                                )}
                              </span>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-2 pt-2 border-t border-stone-100 text-xs font-medium text-stone-500">
                    Meal total: {Math.round(mealMacros.cal)} cal · P {mealMacros.p.toFixed(0)}g · F {mealMacros.f.toFixed(0)}g · C {mealMacros.c.toFixed(0)}g{mealMacros.fiber > 0 ? ` · Fiber ${mealMacros.fiber.toFixed(0)}g` : ""}
                  </div>
                  <button
                    type="button"
                    onClick={() => openAddFood(meal.id)}
                    className="mt-2 text-base font-medium text-brand-600 hover:underline"
                  >
                    + Add Food / Drink
                  </button>
                </div>
              );
            })}
          </div>

          {board && (
            <div className="mb-6 p-4 rounded-xl border border-stone-200 bg-white">
              {isToday && board.goals_configured && (
                <div className="flex flex-wrap gap-2">
                  {!board.finished ? (
                    <button
                      type="button"
                      disabled={finishSaving || dayTotal.cal <= 0}
                      onClick={() => void setMacroLogFinished(true)}
                      className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
                    >
                      {finishSaving ? "Saving…" : "Finish today's log"}
                    </button>
                  ) : (
                    <>
                      <span className="text-sm text-emerald-700 font-medium self-center">Finished for today ✓</span>
                      <button
                        type="button"
                        disabled={finishSaving}
                        onClick={() => void setMacroLogFinished(false)}
                        className="px-3 py-2 rounded-lg border border-stone-300 text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50"
                      >
                        Reopen log
                      </button>
                    </>
                  )}
                </div>
              )}
              {!board.goals_configured ? (
                <p className="text-sm text-stone-600">
                  Set daily calorie + protein/fat/carb % goals on{" "}
                  <Link href="/member/macros" className="font-medium text-brand-700 hover:underline">
                    My Macros
                  </Link>{" "}
                  for this day to score. (Weight goal alone doesn&apos;t count.)
                </p>
              ) : !board.countable ? (
                <p className="text-sm text-stone-600 mt-3">
                  Today&apos;s log scores after midnight, or tap <strong>Finish today&apos;s log</strong> when you&apos;re done eating.
                </p>
              ) : board.hit ? (
                <p className="text-sm font-medium text-emerald-700 mt-3">Counts for The Board this week ✓</p>
              ) : (
                <p className="text-sm text-amber-800 mt-3">
                  Logged, but didn&apos;t meet targets on: {board.miss_reasons.join(", ")}. Each macro uses a {board.tolerance_percent}% band
                  (calories ±{board.tolerance_percent}%; protein up to {board.tolerance_percent}% below goal; fat and carbs up to{" "}
                  {board.tolerance_percent}% above goal).
                </p>
              )}
              {!isToday && board.countable && (
                <p className="mt-2 text-xs text-stone-500">Past days lock at midnight gym time — no finish button needed.</p>
              )}
            </div>
          )}

          {/* Today's progress: Pono plate trackers */}
          {(goals.calories_goal != null && goals.calories_goal > 0) && (() => {
            const calGoal = goals.calories_goal ?? 0;
            const pPct = (goals.protein_pct ?? 0) / 100;
            const fPct = (goals.fat_pct ?? 0) / 100;
            const cPct = (goals.carbs_pct ?? 0) / 100;
            const goalP = calGoal > 0 ? (pPct * calGoal) / 4 : 0;
            const goalF = calGoal > 0 ? (fPct * calGoal) / 9 : 0;
            const goalC = calGoal > 0 ? (cPct * calGoal) / 4 : 0;
            return (
              <div className="mb-6 p-4 rounded-xl border border-stone-200 bg-white">
                <p className="font-semibold text-stone-800 mb-4">{isToday ? "Today's progress" : "Day totals"}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
                  <PonoPlateTracker label="Calories" current={dayTotal.cal} goal={calGoal} unit="cal" fillColorClass="bg-brand-500" />
                  <PonoPlateTracker label="Protein" current={dayTotal.p} goal={goalP} unit="g" fillColorClass="bg-blue-500" />
                  <PonoPlateTracker label="Fat" current={dayTotal.f} goal={goalF} unit="g" fillColorClass="bg-amber-500" />
                  <PonoPlateTracker label="Carbs" current={dayTotal.c} goal={goalC} unit="g" fillColorClass="bg-emerald-500" />
                </div>
              </div>
            );
          })()}

          {goals.calories_goal != null && goals.calories_goal > 0 && (
            <MacroMealMachine
              date={date}
              goals={{
                calories_goal: goals.calories_goal,
                protein_pct: goals.protein_pct,
                fat_pct: goals.fat_pct,
                carbs_pct: goals.carbs_pct,
              }}
              consumed={{ cal: dayTotal.cal, p: dayTotal.p, f: dayTotal.f, c: dayTotal.c }}
            />
          )}

          {/* Day totals table + pie charts */}
          {(() => {
            const calGoal = goals.calories_goal ?? 0;
            const pPct = (goals.protein_pct ?? 0) / 100;
            const fPct = (goals.fat_pct ?? 0) / 100;
            const cPct = (goals.carbs_pct ?? 0) / 100;
            const goalP = calGoal > 0 ? (pPct * calGoal) / 4 : 0;
            const goalF = calGoal > 0 ? (fPct * calGoal) / 9 : 0;
            const goalC = calGoal > 0 ? (cPct * calGoal) / 4 : 0;
            const fiberGoal = goals.fiber_goal ?? 0;
            const fmt = (n: number) => (n >= 1000 ? Math.round(n).toLocaleString() : n.toFixed(0));
            const remaining = (val: number, goal: number) => (goal > 0 ? goal - val : null);
            // Pie chart: P/F/C as % of calories. P=4cal/g, F=9cal/g, C=4cal/g
            const pCal = dayTotal.p * 4;
            const fCal = dayTotal.f * 9;
            const cCal = dayTotal.c * 4;
            const totalMacroCal = pCal + fCal + cCal;
            const currentPct = totalMacroCal > 0
              ? { p: (pCal / totalMacroCal) * 100, f: (fCal / totalMacroCal) * 100, c: (cCal / totalMacroCal) * 100 }
              : { p: 0, f: 0, c: 0 };
            const goalPct = { p: goals.protein_pct ?? 0, f: goals.fat_pct ?? 0, c: goals.carbs_pct ?? 0 };
            const totalGoalPct = goalPct.p + goalPct.f + goalPct.c;
            const normGoal = totalGoalPct > 0 ? { p: goalPct.p / totalGoalPct * 100, f: goalPct.f / totalGoalPct * 100, c: goalPct.c / totalGoalPct * 100 } : { p: 33.33, f: 33.33, c: 33.34 };

            function PieChart({ pct }: { pct: { p: number; f: number; c: number } }) {
              const p = Math.max(0, Math.min(100, pct.p));
              const f = Math.max(0, Math.min(100, pct.f));
              const c = Math.max(0, Math.min(100, pct.c));
              const total = p + f + c;
              const scale = total > 0 ? 100 / total : 1;
              const pEnd = p * scale;
              const fEnd = pEnd + f * scale;
              return (
                <div
                  className="w-full max-w-[120px] mx-auto rounded-full"
                  style={{
                    aspectRatio: "1",
                    background: `conic-gradient(
                      #3b82f6 0% ${pEnd}%,
                      #f59e0b ${pEnd}% ${fEnd}%,
                      #10b981 ${fEnd}% 100%
                    )`,
                  }}
                />
              );
            }

            return (
              <div className="mb-8 p-4 rounded-xl border-2 border-stone-200 bg-stone-50">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-stone-200">
                        <th className="text-left py-2 pr-4 font-medium text-stone-600"></th>
                        <th className="text-right py-2 px-2 font-medium text-stone-600">Calories</th>
                        <th className="text-right py-2 px-2 font-medium text-stone-600">Protein</th>
                        <th className="text-right py-2 px-2 font-medium text-stone-600">Fat</th>
                        <th className="text-right py-2 px-2 font-medium text-stone-600">Carbs</th>
                        <th className="text-right py-2 px-2 font-medium text-stone-600">Fiber</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-stone-100">
                        <td className="py-2 pr-4 font-medium text-stone-700">Total So Far</td>
                        <td className="text-right py-2 px-2">{fmt(dayTotal.cal)}</td>
                        <td className="text-right py-2 px-2">{dayTotal.p.toFixed(0)}g</td>
                        <td className="text-right py-2 px-2">{dayTotal.f.toFixed(0)}g</td>
                        <td className="text-right py-2 px-2">{dayTotal.c.toFixed(0)}g</td>
                        <td className="text-right py-2 px-2">{dayTotal.fiber.toFixed(0)}g</td>
                      </tr>
                      <tr className="border-b border-stone-100">
                        <td className="py-2 pr-4 font-medium text-stone-700">Daily Goal</td>
                        <td className="text-right py-2 px-2">{calGoal > 0 ? fmt(calGoal) : "—"}</td>
                        <td className="text-right py-2 px-2">{goalP > 0 ? `${goalP.toFixed(0)}g` : "—"}</td>
                        <td className="text-right py-2 px-2">{goalF > 0 ? `${goalF.toFixed(0)}g` : "—"}</td>
                        <td className="text-right py-2 px-2">{goalC > 0 ? `${goalC.toFixed(0)}g` : "—"}</td>
                        <td className="text-right py-2 px-2">{fiberGoal > 0 ? `${fiberGoal.toFixed(0)}g` : "—"}</td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium text-stone-700">Remaining</td>
                        <td className="text-right py-2 px-2">
                          {remaining(dayTotal.cal, calGoal) != null ? (
                            <span className={remaining(dayTotal.cal, calGoal)! >= 0 ? "text-emerald-600" : "text-amber-600"}>
                              {remaining(dayTotal.cal, calGoal)! >= 0 ? "+" : ""}{fmt(remaining(dayTotal.cal, calGoal)!)}
                            </span>
                          ) : "—"}
                        </td>
                        <td className="text-right py-2 px-2">
                          {remaining(dayTotal.p, goalP) != null ? `${remaining(dayTotal.p, goalP)! >= 0 ? "+" : ""}${remaining(dayTotal.p, goalP)!.toFixed(0)}g` : "—"}
                        </td>
                        <td className="text-right py-2 px-2">
                          {remaining(dayTotal.f, goalF) != null ? `${remaining(dayTotal.f, goalF)! >= 0 ? "+" : ""}${remaining(dayTotal.f, goalF)!.toFixed(0)}g` : "—"}
                        </td>
                        <td className="text-right py-2 px-2">
                          {remaining(dayTotal.c, goalC) != null ? `${remaining(dayTotal.c, goalC)! >= 0 ? "+" : ""}${remaining(dayTotal.c, goalC)!.toFixed(0)}g` : "—"}
                        </td>
                        <td className="text-right py-2 px-2">
                          {remaining(dayTotal.fiber, fiberGoal) != null ? `${remaining(dayTotal.fiber, fiberGoal)! >= 0 ? "+" : ""}${remaining(dayTotal.fiber, fiberGoal)!.toFixed(0)}g` : "—"}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                {(goals.protein_pct != null || goals.fat_pct != null || goals.carbs_pct != null) && (
                  <div className="mt-4 pt-4 border-t border-stone-200 flex flex-wrap gap-6 items-center justify-center">
                    <div className="text-center">
                      <p className="text-xs font-medium text-stone-500 mb-1">Today&apos;s ratio</p>
                      <PieChart pct={currentPct} />
                      <p className="text-xs text-stone-400 mt-1">P {currentPct.p.toFixed(0)}% · F {currentPct.f.toFixed(0)}% · C {currentPct.c.toFixed(0)}%</p>
                    </div>
                    <div className="text-center">
                      <p className="text-xs font-medium text-stone-500 mb-1">Goal ratio</p>
                      <PieChart pct={normGoal} />
                      <p className="text-xs text-stone-400 mt-1">P {normGoal.p.toFixed(0)}% · F {normGoal.f.toFixed(0)}% · C {normGoal.c.toFixed(0)}%</p>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* My Favorites card */}
          <div className="mt-8 p-4 rounded-xl border border-stone-200 bg-white">
            <h2 className="font-semibold text-stone-800 mb-2">My Favorites</h2>
            <input
              type="text"
              value={favoritesSearch}
              onChange={(e) => setFavoritesSearch(e.target.value)}
              placeholder="Search favorites…"
              className="w-full mb-3 px-3 py-2 rounded-lg border border-stone-200 text-sm"
            />
            {favorites.filter((f) => !favoritesSearch.trim() || f.name.toLowerCase().includes(favoritesSearch.toLowerCase())).length === 0 ? (
              <p className="text-stone-500 text-sm mb-2">
                {favoritesSearch.trim() ? "No favorites match." : "No favorites yet."}
              </p>
            ) : (
              <ul className="space-y-3 mb-3">
                {favorites
                  .filter((f) => !favoritesSearch.trim() || f.name.toLowerCase().includes(favoritesSearch.toLowerCase()))
                  .map((fav) => (
                    <li key={fav.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 py-1.5">
                      <span className="text-sm text-stone-700 sm:truncate sm:min-w-0">{capitalizeWords(fav.name)}</span>
                      <div className="flex flex-wrap gap-1 shrink-0">
                        {day?.meals.map((meal) => (
                          <button
                            key={meal.id}
                            type="button"
                            onClick={async () => {
                              setAddingFavoriteToMeal({ favId: fav.id, mealId: meal.id });
                              try {
                                const res = await fetch(`/api/member/journal/meals/${meal.id}/entries`, {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ favorite_id: fav.id }),
                                });
                                if (res.ok) fetchDay();
                                else alert("Failed to add");
                              } finally {
                                setAddingFavoriteToMeal(null);
                              }
                            }}
                            disabled={addingFavoriteToMeal?.favId === fav.id && addingFavoriteToMeal?.mealId === meal.id}
                            className="px-2 py-0.5 rounded text-xs font-medium bg-brand-100 text-brand-800 hover:bg-brand-200 disabled:opacity-50"
                          >
                            {addingFavoriteToMeal?.favId === fav.id && addingFavoriteToMeal?.mealId === meal.id ? "…" : `+ ${meal.name}`}
                          </button>
                        ))}
                      </div>
                    </li>
                  ))}
              </ul>
            )}
            <Link href="/member/macros/favorites" className="text-brand-600 hover:underline text-sm font-medium">
              Manage Favorites →
            </Link>
          </div>

          {/* Delete day */}
          <div className="pt-4 border-t border-stone-200 mt-6">
            <button
              type="button"
              onClick={handleDeleteDay}
              disabled={deletingDay}
              className="text-sm text-red-600 hover:underline disabled:opacity-50"
            >
              {deletingDay ? "Deleting…" : "Delete this day"}
            </button>
          </div>
        </>
      )}

      {/* Add Food modal */}
      {addFoodMealId != null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 md:left-56"
          onClick={() => { setAddFoodMealId(null); setBarcodeResultPending(null); }}
        >
          <div className="bg-white rounded-xl shadow-lg max-w-md w-full max-h-[85vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b border-stone-200 flex justify-between items-center">
              <h2 className="font-semibold text-stone-800">Add Food / Drink</h2>
              <button type="button" onClick={() => { setAddFoodMealId(null); setBarcodeResultPending(null); }} className="p-1 text-stone-500 hover:bg-stone-100 rounded">✕</button>
            </div>
            <div className="p-4 overflow-y-auto space-y-4">
              <div>
                <label className="block text-sm font-medium text-stone-600 mb-1">Scan Or Enter Barcode</label>
                <p className="text-xs text-stone-400 mb-1">Searches Open Food Facts (packaged foods worldwide). Use the camera or type the barcode.</p>
                {showCameraScanner ? (
                  <Suspense fallback={<div className="py-8 text-center text-stone-500 text-sm">Loading camera…</div>}>
                    <CameraBarcodeScanner
                      onScan={handleBarcodeScannedFromCamera}
                      onClose={() => setShowCameraScanner(false)}
                    />
                  </Suspense>
                ) : (
                  <>
                    <div className="flex gap-2 mb-2">
                      <button
                        type="button"
                        onClick={() => setShowCameraScanner(true)}
                        className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700"
                      >
                        <span aria-hidden>📷</span>
                        Scan with camera
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        ref={barcodeInputRef}
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        value={barcodeInput}
                        onChange={(e) => {
                          setBarcodeInput(e.target.value);
                          setBarcodeNotFound(false);
                          setSelectedDbFood(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleBarcodeLookup();
                          }
                        }}
                        placeholder="Or type barcode (e.g. 012345678901)"
                        className="flex-1 px-3 py-2 rounded-lg border border-stone-200"
                      />
                      <button
                        type="button"
                        onClick={handleBarcodeLookup}
                        disabled={barcodeLookupLoading || !barcodeInput.trim()}
                        className="px-4 py-2 rounded-lg bg-stone-700 text-white text-sm font-medium hover:bg-stone-800 disabled:opacity-50"
                      >
                        {barcodeLookupLoading ? "Looking up…" : "Look up"}
                      </button>
                    </div>
                  </>
                )}
                {barcodeNotFound && !showCameraScanner && (
                  <p className="mt-1 text-sm text-amber-600">Not found in Open Food Facts. Try another barcode or use the AI lookup below.</p>
                )}
                {barcodeNotFound && showCameraScanner && (
                  <p className="mt-2 text-sm text-amber-600">Not found in Open Food Facts. Try another barcode or use the AI lookup below.</p>
                )}
                {selectedDbFood != null && (
                  <p className="mt-1 text-sm text-emerald-600 font-medium">Found: {selectedDbFood.name}</p>
                )}
                {barcodeResultPending != null && (
                  <div className="mt-3 p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                    <p className="text-sm font-medium text-emerald-800 mb-1">Found!</p>
                    <p className="text-sm text-stone-700">{barcodeResultPending.name}</p>
                    <p className="text-xs text-stone-500 mt-0.5">
                      {barcodeResultPending.calories != null ? `${barcodeResultPending.calories} cal` : ""}
                      {barcodeResultPending.protein_g != null ? ` · P ${barcodeResultPending.protein_g}g` : ""}
                      {barcodeResultPending.fat_g != null ? ` F ${barcodeResultPending.fat_g}g` : ""}
                      {barcodeResultPending.carbs_g != null ? ` C ${barcodeResultPending.carbs_g}g` : ""}
                    </p>
                    <div className="flex gap-2 mt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOffFood(barcodeResultPending);
                          setBarcodeResultPending(null);
                          setAddAmount("1");
                          setAddMeasurement(barcodeResultPending.serving_size_unit ?? "servings");
                        }}
                        className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700"
                      >
                        Add to meal
                      </button>
                      <button
                        type="button"
                        onClick={() => setBarcodeResultPending(null)}
                        className="px-3 py-1.5 rounded-lg border border-stone-200 text-stone-600 text-sm hover:bg-stone-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {SHOW_FOOD_SEARCH && (
              <div>
                <label className="block text-sm font-medium text-stone-600 mb-1">Search USDA + Open Food Facts</label>
                <p className="text-xs text-stone-400 mb-1">Include the brand name (e.g. Nabisco Oreo) for more specific results.</p>
                <input
                  type="text"
                  value={foodSearch}
                  onChange={(e) => {
                    setFoodSearch(e.target.value);
                    setSelectedUsdaFood(null);
                    setSelectedUsdaPortions(null);
                    setSelectedOffFood(null);
                    setSelectedFavoriteId(null);
                    setSelectedDbFood(null);
                  }}
                  placeholder="e.g. cereal, chicken breast, Nutella"
                  className="w-full px-3 py-2 rounded-lg border border-stone-200"
                />
                {searching && <p className="mt-1 text-sm text-stone-500">Searching both sources…</p>}
                {!searching && foodSearch.trim() && mergedSearchResults.length === 0 && (
                  <p className="mt-1 text-sm text-stone-500">No English results. Try another search.</p>
                )}
                {!searching && mergedSearchResults.length > 0 && (
                  <>
                    <p className="mt-1 text-xs text-stone-400">Most relevant first. English only. Quality checked.</p>
                    <ul className="mt-1 border border-stone-200 rounded-lg divide-y max-h-64 overflow-y-auto">
                      {mergedSearchResults.map((hit) => {
                        const key = hit.source === "usda" ? `usda-${hit.data.fdcId}` : `off-${hit.data.barcode}`;
                        if (hit.source === "usda") {
                          const f = hit.data;
                          const mPer100 = usdaMacros(f);
                          const quality = validateMacros({ calories: mPer100.cal ?? null, protein_g: mPer100.p ?? null, fat_g: mPer100.f ?? null, carbs_g: mPer100.c ?? null });
                          const servingGrams = f.servingSize != null && f.servingSizeUnit ? unitToGrams(f.servingSize, f.servingSizeUnit) : null;
                          const isVolumeServing = getUnitType(f.servingSizeUnit) === "volume";
                          const factor = servingGrams != null && servingGrams > 0 ? servingGrams / 100 : 1;
                          const canShowPerServing = !isVolumeServing || servingGrams != null;
                          const displayCal = canShowPerServing && mPer100.cal != null ? Math.round(mPer100.cal * factor) : null;
                          const displayP = canShowPerServing && mPer100.p != null ? Math.round(mPer100.p * factor * 10) / 10 : null;
                          const displayF = canShowPerServing && mPer100.f != null ? Math.round(mPer100.f * factor * 10) / 10 : null;
                          const displayC = canShowPerServing && mPer100.c != null ? Math.round(mPer100.c * factor * 10) / 10 : null;
                          // Label: show "100 g" when reference is 100g so numbers clearly match; otherwise show portion (e.g. 3.5 oz, 85 g)
                          const is100g = servingGrams != null && Math.abs(servingGrams - 100) < 0.5;
                          const servingDisplay =
                            f.servingSize != null && f.servingSizeUnit
                              ? is100g
                                ? "100 g"
                                : formatServingForDisplay(f.servingSize, f.servingSizeUnit)
                              : null;
                          const isSelected = selectedUsdaFood?.fdcId === f.fdcId;
                          return (
                            <li key={key}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedUsdaFood(f);
                                  setSelectedOffFood(null);
                                  setSelectedFavoriteId(null);
                                  setSelectedDbFood(null);
                                  setSelectedUsdaPortions(null);
                                  fetch(`/api/foods/fetch-usda?fdcId=${f.fdcId}`)
                                    .then((r) => (r.ok ? r.json() : null))
                                    .then((full: { foodPortions?: USDAFoodPortion[] } | null) => {
                                      const fromApi = full?.foodPortions ? parseUsdaVolumePortions(full.foodPortions) : null;
                                      setSelectedUsdaPortions(fromApi ?? null);
                                    })
                                    .catch(() => {});
                                }}
                                className={`w-full text-left px-3 py-2.5 text-sm ${isSelected ? "bg-brand-100 text-brand-800" : "text-stone-700 hover:bg-stone-50"}`}
                              >
                                <span className="flex items-baseline gap-2 flex-wrap">
                                  <span className="shrink-0 rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-500">USDA</span>
                                  <span className="font-medium text-stone-800 shrink-0">
                                  {servingDisplay ?? (f.servingSizeUnit && getUnitType(f.servingSizeUnit) === "serving" && f.servingSize === 1 ? "1 serving" : "1")}
                                </span>
                                  <span className="text-stone-600">{f.description ?? "Unknown"}</span>
                                  {quality.valid ? (
                                    <span className="ml-auto text-xs text-emerald-600 font-medium" title="Macros consistent">✓ OK</span>
                                  ) : quality.issues.length > 0 ? (
                                    <span className="ml-auto text-xs text-amber-600 font-medium" title={quality.issues.join("; ")}>Check</span>
                                  ) : null}
                                </span>
                                <span className="text-stone-500 text-xs block mt-0.5">
                                  {displayCal != null && <span>{displayCal} cal</span>}
                                  {displayP != null && <span> · P {displayP}g</span>}
                                  {displayF != null && <span> F {displayF}g</span>}
                                  {displayC != null && <span> C {displayC}g</span>}
                                  {displayCal == null && displayP == null && isVolumeServing && <span className="text-amber-600">per serving unknown (volume)</span>}
                                  {f.dataType && <span> · {f.dataType}</span>}
                                </span>
                              </button>
                            </li>
                          );
                        }
                        const f = hit.data;
                        const quality = validateMacros({ calories: f.calories, protein_g: f.protein_g, fat_g: f.fat_g, carbs_g: f.carbs_g, fiber_g: f.fiber_g });
                        const servingDisplayRaw = f.serving_size != null && f.serving_size_unit ? formatServingForDisplay(f.serving_size, f.serving_size_unit) : null;
                        const servingDisplay = servingDisplayRaw ?? (f.serving_size_unit && getUnitType(f.serving_size_unit) === "serving" && f.serving_size === 1 ? "1 serving" : "100 g");
                        const servingGrams = f.serving_size != null && f.serving_size_unit ? unitToGrams(f.serving_size, f.serving_size_unit) : null;
                        const isVolumeServingOff = getUnitType(f.serving_size_unit) === "volume";
                        // OFF normalizeOFFProduct already returns nutrients for the displayed serving (per-serving when not 100g). Show as-is.
                        const canShowPerServingOff = !isVolumeServingOff || servingGrams != null;
                        const displayCal = canShowPerServingOff && f.calories != null ? Math.round(f.calories) : null;
                        const displayP = canShowPerServingOff && f.protein_g != null ? Math.round(f.protein_g * 10) / 10 : null;
                        const displayF = canShowPerServingOff && f.fat_g != null ? Math.round(f.fat_g * 10) / 10 : null;
                        const displayC = canShowPerServingOff && f.carbs_g != null ? Math.round(f.carbs_g * 10) / 10 : null;
                        const isSelected = selectedOffFood?.barcode === f.barcode;
                        return (
                          <li key={key}>
                            <button
                              type="button"
                              onClick={() => { setSelectedOffFood(f); setSelectedUsdaFood(null); setSelectedFavoriteId(null); setSelectedDbFood(null); }}
                              className={`w-full text-left px-3 py-2.5 text-sm ${isSelected ? "bg-brand-100 text-brand-800" : "text-stone-700 hover:bg-stone-50"}`}
                            >
                              <span className="flex items-baseline gap-2 flex-wrap">
                                <span className="shrink-0 rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-500">OFF</span>
                                <span className="font-medium text-stone-800 shrink-0">{servingDisplay}</span>
                                <span className="text-stone-600">{f.name}</span>
                                {quality.valid ? (
                                  <span className="ml-auto text-xs text-emerald-600 font-medium" title="Macros consistent">✓ OK</span>
                                ) : quality.issues.length > 0 ? (
                                  <span className="ml-auto text-xs text-amber-600 font-medium" title={quality.issues.join("; ")}>Check</span>
                                ) : null}
                              </span>
                              <span className="text-stone-500 text-xs block mt-0.5">
                                {displayCal != null && <span>{displayCal} cal</span>}
                                {displayP != null && <span> · P {displayP}g</span>}
                                {displayF != null && <span> F {displayF}g</span>}
                                {displayC != null && <span> C {displayC}g</span>}
                                {displayCal == null && displayP == null && isVolumeServingOff && <span className="text-amber-600">per serving unknown (volume)</span>}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
              )}
              <div>
                <label className="block text-sm font-medium text-stone-600 mb-1">Or Calculate Macros</label>
                <p className="text-xs text-stone-400 mb-1">
                  Food, brand, recipe link, or pasted ingredients — include amounts or &quot;serves 4&quot; when you have them.
                  Best results with ingredient lines; links are a hint for the calculator.
                </p>
                <div className="relative flex gap-2">
                  <div className="flex-1 min-w-0 relative">
                    <input
                      type="text"
                      value={aiFood}
                      onChange={(e) => { setAiFood(e.target.value); setAiError(null); setAiResult(null); }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (aiSuggestions.length > 0) {
                            const first = aiSuggestions[0];
                            setAiFood(first.food);
                            setAiResult({ calories: first.calories, protein_g: first.protein_g, fat_g: first.fat_g, carbs_g: first.carbs_g });
                            setAiSuggestions([]);
                          } else {
                            handleAiCalculate();
                          }
                        }
                        if (e.key === "Escape") setAiSuggestions([]);
                      }}
                      placeholder="Recipe URL, ingredients, or e.g. 2 cups rice, 1 banana"
                      className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-white text-sm"
                    />
                    {aiSuggestionsLoading && aiSuggestions.length === 0 && aiFood.trim().length >= 2 && (
                      <div className="absolute top-full left-0 right-0 mt-1 px-3 py-2 text-xs text-stone-500 bg-stone-50 border border-stone-200 rounded-lg">Searching cache…</div>
                    )}
                    {aiSuggestions.length > 0 && (
                      <ul className="absolute top-full left-0 right-0 mt-1 z-10 border border-stone-200 rounded-lg bg-white shadow-lg divide-y divide-stone-100 max-h-48 overflow-y-auto">
                        {aiSuggestions.map((s, i) => (
                          <li key={`${s.food}-${i}`}>
                            <button
                              type="button"
                              onClick={() => {
                                setAiFood(s.food);
                                setAiResult({ calories: s.calories, protein_g: s.protein_g, fat_g: s.fat_g, carbs_g: s.carbs_g });
                                setAiSuggestions([]);
                              }}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-stone-50 flex justify-between items-center gap-2"
                            >
                              <span className="text-stone-800 truncate">{capitalizeWords(s.food)}</span>
                              <span className="text-stone-500 text-xs shrink-0">{s.calories} cal · P {s.protein_g}g · F {s.fat_g}g · C {s.carbs_g}g</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleAiCalculate}
                    disabled={aiCalculating}
                    className="px-4 py-2 rounded-lg bg-stone-700 text-white text-sm font-medium hover:bg-stone-800 disabled:opacity-50 shrink-0"
                  >
                    {aiCalculating ? "Calculating…" : "Calculate"}
                  </button>
                </div>
                {aiError && <p className="text-amber-600 text-sm mt-1">{aiError}</p>}
                {aiResult != null && (
                  <div className="mt-2 px-3 py-2 rounded-lg bg-stone-50 border border-stone-200 text-sm">
                    <span className="text-stone-600">
                      {aiResult.calories} cal · P {aiResult.protein_g}g · F {aiResult.fat_g}g · C {aiResult.carbs_g}g
                    </span>
                    <button
                      type="button"
                      onClick={handleAddAiEntry}
                      disabled={addingAiEntry}
                      className="ml-2 px-2 py-1 rounded bg-brand-600 text-white text-xs font-medium hover:bg-brand-700 disabled:opacity-50"
                    >
                      {addingAiEntry ? "Adding…" : "Add to meal"}
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-stone-600 mb-1">Add From Favorites</label>
                <input
                  type="text"
                  value={addFoodFavoritesSearch}
                  onChange={(e) => setAddFoodFavoritesSearch(e.target.value)}
                  placeholder="Search favorites…"
                  className="w-full mb-2 px-3 py-2 rounded-lg border border-stone-200 text-sm"
                />
                {favorites.length === 0 ? (
                  <p className="text-stone-400 text-sm">No favorites yet. <Link href="/member/macros/favorites" className="text-brand-600 hover:underline">Manage Favorites</Link> to add some.</p>
                ) : (
                  <ul className="border border-stone-200 rounded-lg divide-y max-h-40 overflow-y-auto">
                    {favorites
                      .filter((f) => !addFoodFavoritesSearch.trim() || f.name.toLowerCase().includes(addFoodFavoritesSearch.toLowerCase()))
                      .map((fav) => (
                        <li key={fav.id}>
                          <button
                            type="button"
                            onClick={() => { setSelectedFavoriteId(fav.id); setSelectedUsdaFood(null); setSelectedOffFood(null); setSelectedDbFood(null); }}
                            className={`w-full text-left px-3 py-2 text-sm ${selectedFavoriteId === fav.id ? "bg-brand-100 text-brand-800" : "text-stone-700 hover:bg-stone-50"}`}
                          >
                            {capitalizeWords(fav.name)}
                            {fav.items?.length > 0 && <span className="text-stone-400 ml-1">({fav.items.length} items)</span>}
                          </button>
                        </li>
                      ))}
                  </ul>
                )}
                {favorites.length > 0 && (
                  <Link href="/member/macros/favorites" className="text-brand-600 hover:underline text-xs mt-1 inline-block">Manage Favorites →</Link>
                )}
              </div>
            </div>
            {(selectedUsdaFood != null || selectedOffFood != null || selectedFavoriteId != null || selectedDbFood != null) && (
              <div className="px-4 py-3 border-t border-stone-200 bg-stone-50 space-y-3">
                <div>
                  <label className="block text-sm font-medium text-stone-600 mb-1">Quantity</label>
                  <input
                    type="number"
                    step={addFoodUnitType === "serving" ? "0.25" : "0.1"}
                    min="0.1"
                    value={addAmount}
                    onChange={(e) => setAddAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-stone-600 mb-1">Measurement</label>
                  <select
                    value={addMeasurement}
                    onChange={(e) => setAddMeasurement(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-white"
                  >
                    {addFoodMeasurementOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            <div className="p-4 border-t border-stone-200 flex gap-2">
              <button
                type="button"
                onClick={handleAddEntry}
                disabled={addingEntry || (selectedUsdaFood == null && selectedOffFood == null && selectedFavoriteId == null && selectedDbFood == null)}
                className="px-4 py-2 rounded-lg bg-brand-600 text-white font-medium hover:bg-brand-700 disabled:opacity-50"
              >
                {addingEntry ? "Adding…" : "Add"}
              </button>
              <button type="button" onClick={() => { setAddFoodMealId(null); setBarcodeResultPending(null); }} className="px-4 py-2 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save to Favorites modal */}
      {(saveFavFromEntry != null || saveFavFromMealId != null) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 md:left-56"
          onClick={() => { setSaveFavFromEntry(null); setSaveFavFromMealId(null); }}
        >
          <div className="bg-white rounded-xl shadow-lg max-w-sm w-full p-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-semibold text-stone-800 mb-2">Save to My Favorites</h2>
            <input
              type="text"
              value={saveFavName}
              onChange={(e) => setSaveFavName(e.target.value)}
              placeholder="e.g. Grandma's mashed potatoes"
              className="w-full px-3 py-2 rounded-lg border border-stone-200 mb-4"
            />
            <div className="flex gap-2">
              <button type="button" onClick={handleSaveFavorite} disabled={savingFavorite || !saveFavName.trim()} className="px-4 py-2 rounded-lg bg-brand-600 text-white font-medium hover:bg-brand-700 disabled:opacity-50">
                {savingFavorite ? "Saving…" : "Save"}
              </button>
              <button type="button" onClick={() => { setSaveFavFromEntry(null); setSaveFavFromMealId(null); setSaveFavName(""); }} className="px-4 py-2 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
