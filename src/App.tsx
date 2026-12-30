import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import {
  Flame,
  Droplets,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Play,
  Square,
  Plus,
  Minus,
  Home,
  Navigation,
  Moon,
  Sun,
  Download,
  Upload,
  Smartphone,
  X,
  BookOpen,
  Timer,
  Coffee,
  StickyNote,
  Award,
} from 'lucide-react';

// ============================================================================
// LOCAL STORAGE KEYS (100% ON-DEVICE, BACKWARD-COMPATIBLE WITH V4)
// ============================================================================
const APP_ID = 'giovanni-nightshift-365';
const STORAGE_DAYS_KEY = `giovanni_days_v4_${APP_ID}`;
const STORAGE_PREFS_KEY = `giovanni_prefs_v4_${APP_ID}`;
const STORAGE_INSTALL_DISMISSED_KEY = `giovanni_install_dismissed_${APP_ID}`;

type WorkoutId = 'upperA' | 'lowerA' | 'upperB' | 'lowerB' | 'run' | 'rest';
type LiftWorkoutId = 'upperA' | 'lowerA' | 'upperB' | 'lowerB';
type ShiftOverride = 'N' | 'OFF' | null;
type BlockCategory = 'work' | 'reading' | 'routine' | 'sleep' | 'lift';

interface WorkoutOption {
  id: WorkoutId;
  label: string;
  short: string;
  isLift: boolean;
}

interface LiftItem {
  text: string;
  badge?: string;
}

interface WorkoutDetail {
  label: string;
  lifts: LiftItem[];
}

interface DayRecord {
  dateKey: string;
  shiftOverride: ShiftOverride;
  workoutOverride: WorkoutId | null;
  homeEarly: boolean;
  earlyArrivalMins: number;
  manualReadingMins: number;
  blockReadingCredits: Record<string, number>;
  waterDots: boolean[];
  checkedIds: Record<string, boolean>;
  liftChecks: Record<string, boolean>;
  note: string;
}

interface FinishedBook {
  title: string;
  finishedOn: string;
}

interface UserPrefs {
  shiftStartHour: 19 | 20;
  activeTimerStartMs: number | null;
  activeTimerDateKey: string | null;
  currentBook: string;
  finishedBooks: FinishedBook[];
  liftWeights: Record<string, string>;
}

interface ScheduleBlock {
  id: string;
  startMin: number;
  endMin: number;
  title: string;
  subtitle: string;
  category: BlockCategory;
  readingCredit: number;
  workoutKey?: LiftWorkoutId;
  supportsHomeEarly?: boolean;
  isEarlySplitBlock?: boolean;
  autoFillIV?: boolean;
}

interface DayPlan {
  blocks: ScheduleBlock[];
  workedPrevNight: boolean;
  worksTonight: boolean;
  workoutId: WorkoutId;
  archetypeLabel: string;
  readingTarget: number;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// ============================================================================
// HAPTIC & GENTLE AUDIO HELPERS
// ============================================================================
const hapticTap = (ms = 10) => {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore on unsupported devices (e.g. iOS Safari)
  }
};

const playRestCompleteChime = () => {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [587.33, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.3);
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 800);
  } catch {
    // Audio playback blocked or unavailable
  }
  hapticTap(60);
};

// ============================================================================
// GIOVANNI'S REAL ROSTER & WORKOUT SPLIT
//   Wed, Thu, Fri, Sat = Work Night ('N')
//   Sun, Mon, Tue      = Night Off ('OFF')
// ============================================================================
const WORKOUT_OPTIONS: WorkoutOption[] = [
  { id: 'upperA', label: 'Upper A', short: 'Upper A', isLift: true },
  { id: 'lowerA', label: 'Lower A', short: 'Lower A', isLift: true },
  { id: 'upperB', label: 'Upper B', short: 'Upper B', isLift: true },
  { id: 'lowerB', label: 'Lower B', short: 'Lower B', isLift: true },
  { id: 'run', label: '20m Run', short: 'Run', isLift: false },
  { id: 'rest', label: 'Rest / Read', short: 'Rest', isLift: false },
];

const VALID_WORKOUT_IDS = new Set<string>(WORKOUT_OPTIONS.map((w) => w.id));

const WORKOUT_DETAILS: Record<LiftWorkoutId, WorkoutDetail> = {
  upperA: {
    label: 'Upper A',
    lifts: [
      { text: 'Cable Face Pulls + Ext Rotations (warm-up)' },
      { text: 'Flat DB Bench (3×6–10)' },
      { text: 'Neutral-Grip DB Row (3×8–10)' },
      { text: 'Seated DB Overhead Press (3×8–10)' },
      { text: 'Cable Triceps Pushdown (3×10–12)' },
      { text: 'DB Lateral Raises (3×12–15)' },
    ],
  },
  lowerA: {
    label: 'Lower A',
    lifts: [
      { text: 'Leg Press (4×8–10)' },
      { text: 'DB Bulgarian Split Squat (3×8–10/leg)' },
      { text: 'DB RDL or Cable Pull-Through (3×10–12)' },
      { text: 'Standing DB Calf Raises (3×12–15)' },
      { text: 'Cable Crunch (3×12–15)' },
    ],
  },
  upperB: {
    label: 'Upper B (Bicep-Safe)',
    lifts: [
      { text: 'Cable Face Pulls + Neutral Bicep Iso Hold 3×35s (warm-up)' },
      { text: 'Lat Pulldown (3×8–12)' },
      { text: 'Low-Incline DB Press (3×8–10)' },
      { text: 'Neutral Seated Cable Row (3×10–12)' },
      { text: 'Overhead Cable Triceps Ext (3×10–12)' },
      {
        text: 'Neutral Hammer Curls (2×10–12)',
        badge: 'Skip if outer bicep >2/10',
      },
    ],
  },
  lowerB: {
    label: 'Lower B',
    lifts: [
      { text: 'DB Romanian Deadlift (4×8–10)' },
      { text: 'High-Foot Leg Press (3×10–12)' },
      { text: 'DB Goblet Squat (3×10–12)' },
      { text: "DB Farmer's Carries (3×35 yds)" },
      { text: 'Leg Raises (3×12–15)' },
    ],
  },
};

// ============================================================================
// STRICT LOCAL CALENDAR HELPERS (ZERO UTC / ISO DRIFT)
// ============================================================================
const toLocalDateKey = (d: Date): string => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const parseLocalDateKey = (dateKey: string): Date => {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
};

const shiftLocalDateKey = (dateKey: string, deltaDays: number): string => {
  const dt = parseLocalDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateKey(dt);
};

const getRosterDefaultIsWorkNight = (dateKey: string): boolean => {
  const dow = parseLocalDateKey(dateKey).getDay();
  return dow >= 3 && dow <= 6;
};

const getDefaultWorkoutForDate = (dateKey: string): WorkoutId => {
  const dow = parseLocalDateKey(dateKey).getDay();
  const map: WorkoutId[] = [
    'rest',
    'upperA',
    'lowerA',
    'run',
    'upperB',
    'lowerB',
    'run',
  ];
  return map[dow];
};

const isLiftWorkout = (workoutId: WorkoutId): workoutId is LiftWorkoutId =>
  workoutId === 'upperA' ||
  workoutId === 'lowerA' ||
  workoutId === 'upperB' ||
  workoutId === 'lowerB';

const formatClockTime = (dateObj: Date): string =>
  dateObj.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

const formatMinToShort = (mins: number): string => {
  const clamped = Math.max(0, Math.min(1439, Math.floor(mins)));
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'p' : 'a';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')}${suffix}`;
};

const formatMinToRange = (startMin: number, endMin: number): string => {
  const fmt = (val: number, includeSuffix: boolean) => {
    if (val >= 1440) return '12:00 AM';
    const clamped = Math.max(0, Math.floor(val));
    const h24 = Math.floor(clamped / 60);
    const m = clamped % 60;
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return includeSuffix
      ? `${h12}:${String(m).padStart(2, '0')} ${suffix}`
      : `${h12}:${String(m).padStart(2, '0')}`;
  };
  const startPeriod = Math.floor(startMin / 60) >= 12 ? 'PM' : 'AM';
  const endPeriod =
    endMin >= 1440
      ? 'AM'
      : Math.floor(Math.min(1439, endMin) / 60) >= 12
        ? 'PM'
        : 'AM';
  return `${fmt(startMin, startPeriod !== endPeriod)} – ${fmt(endMin, true)}`;
};

const formatCountdown = (secondsRemaining: number): string => {
  const totalSec = Math.max(0, Math.floor(secondsRemaining));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m left`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s left`;
  return `${secs}s left`;
};

const formatStopwatch = (elapsedSeconds: number): string => {
  const totalSec = Math.max(0, Math.floor(elapsedSeconds));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
      2,
      '0'
    )}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
};

const createDefaultDayRecord = (dateKey: string): DayRecord => ({
  dateKey,
  shiftOverride: null,
  workoutOverride: null,
  homeEarly: false,
  earlyArrivalMins: 360,
  manualReadingMins: 0,
  blockReadingCredits: {},
  waterDots: [false, false, false, false, false],
  checkedIds: {},
  liftChecks: {},
  note: '',
});

const normalizeDayRecord = (
  dateKey: string,
  raw?: Partial<DayRecord> & { waterCount?: number }
): DayRecord => {
  const base = createDefaultDayRecord(dateKey);
  if (!raw) return base;

  let waterDots = base.waterDots;
  if (Array.isArray(raw.waterDots) && raw.waterDots.length === 5) {
    waterDots = raw.waterDots.map(Boolean);
  } else if (typeof raw.waterCount === 'number') {
    waterDots = [0, 1, 2, 3, 4].map((i) => i < (raw.waterCount ?? 0));
  }

  const workoutOverride: WorkoutId | null =
    typeof raw.workoutOverride === 'string' &&
    VALID_WORKOUT_IDS.has(raw.workoutOverride)
      ? (raw.workoutOverride as WorkoutId)
      : null;

  const blockReadingCredits: Record<string, number> = {};
  Object.entries(raw.blockReadingCredits || {}).forEach(([k, v]) => {
    const num = Number(v);
    if (Number.isFinite(num) && num > 0) blockReadingCredits[k] = num;
  });

  // Never let manualReadingMins drift below -blockSum (prevents dead +15m taps)
  const blockSum = Object.values(blockReadingCredits).reduce((a, b) => a + b, 0);
  const rawManual =
    typeof raw.manualReadingMins === 'number' &&
    Number.isFinite(raw.manualReadingMins)
      ? raw.manualReadingMins
      : 0;
  const safeManual = Math.max(-blockSum, rawManual);

  return {
    ...base,
    ...raw,
    dateKey,
    shiftOverride:
      raw.shiftOverride === 'N' || raw.shiftOverride === 'OFF'
        ? raw.shiftOverride
        : null,
    workoutOverride,
    homeEarly: Boolean(raw.homeEarly),
    earlyArrivalMins:
      typeof raw.earlyArrivalMins === 'number'
        ? Math.max(300, Math.min(450, raw.earlyArrivalMins))
        : 360,
    manualReadingMins: safeManual,
    blockReadingCredits,
    waterDots,
    checkedIds: { ...(raw.checkedIds || {}) },
    liftChecks: { ...(raw.liftChecks || {}) },
    note: typeof raw.note === 'string' ? raw.note : '',
  };
};

const normalizePrefs = (raw?: Partial<UserPrefs>): UserPrefs => ({
  shiftStartHour: raw?.shiftStartHour === 20 ? 20 : 19,
  activeTimerStartMs:
    typeof raw?.activeTimerStartMs === 'number' ? raw.activeTimerStartMs : null,
  activeTimerDateKey: raw?.activeTimerDateKey || null,
  currentBook: typeof raw?.currentBook === 'string' ? raw.currentBook : '',
  finishedBooks: Array.isArray(raw?.finishedBooks)
    ? raw.finishedBooks.filter(
        (b): b is FinishedBook =>
          Boolean(b) &&
          typeof b.title === 'string' &&
          typeof b.finishedOn === 'string'
      )
    : [],
  liftWeights:
    raw?.liftWeights && typeof raw.liftWeights === 'object'
      ? { ...raw.liftWeights }
      : {},
});

const resolveIsWorkNight = (
  dateKey: string,
  daysMap: Record<string, DayRecord>
): boolean => {
  const rec = daysMap[dateKey];
  if (rec?.shiftOverride === 'N') return true;
  if (rec?.shiftOverride === 'OFF') return false;
  return getRosterDefaultIsWorkNight(dateKey);
};

const resolveWorkoutId = (
  dateKey: string,
  daysMap: Record<string, DayRecord>
): WorkoutId => {
  const rec = daysMap[dateKey];
  if (rec?.workoutOverride) return rec.workoutOverride;
  return getDefaultWorkoutForDate(dateKey);
};

const getSavedDayReadingMins = (dayObj?: DayRecord): number => {
  if (!dayObj) return 0;
  const blockSum = Object.values(dayObj.blockReadingCredits || {}).reduce(
    (acc, v) => acc + (Number(v) || 0),
    0
  );
  return Math.max(0, Math.round((dayObj.manualReadingMins || 0) + blockSum));
};

// ============================================================================
// TRUE OVERNIGHT CARRYOVER SCHEDULE ENGINE (4 REAL-WORLD DAY ARCHETYPES)
// ============================================================================
const buildDayPlan = (
  dateKey: string,
  daysMap: Record<string, DayRecord>,
  shiftStartHour: 19 | 20
): DayPlan => {
  const dayRec = normalizeDayRecord(dateKey, daysMap[dateKey]);
  const prevKey = shiftLocalDateKey(dateKey, -1);
  const workedPrevNight = resolveIsWorkNight(prevKey, daysMap);
  const worksTonight = resolveIsWorkNight(dateKey, daysMap);
  const workoutId = resolveWorkoutId(dateKey, daysMap);
  const leaveMin = shiftStartHour === 20 ? 1185 : 1125;
  const shiftStartLabel = shiftStartHour === 20 ? '8:00 PM' : '7:00 PM';
  const leaveLabel = shiftStartHour === 20 ? '7:45 PM' : '6:45 PM';

  const blocks: ScheduleBlock[] = [];
  let archetypeLabel = '';
  let readingTarget = 95;

  const makeWorkoutBlock = (
    startMin: number,
    endMin: number,
    isOffDayPace = false
  ): ScheduleBlock => {
    const dur = endMin - startMin;
    if (isLiftWorkout(workoutId)) {
      const w = WORKOUT_DETAILS[workoutId];
      return {
        id: 'workout',
        startMin,
        endMin,
        title: `${isOffDayPace ? 'Unhurried ' : ''}Home Gym · ${w.label}`,
        subtitle: `${dur}m session · 2–2.5m rests on heavy sets`,
        category: 'lift',
        workoutKey: workoutId,
        readingCredit: 0,
      };
    }
    if (workoutId === 'run') {
      const bonusRead = Math.max(20, dur - 20);
      return {
        id: 'workout',
        startMin,
        endMin,
        title: `20m Easy Run + ${bonusRead}m Bonus Read`,
        subtitle: `Conversational run · Extra reading pages (+${bonusRead}m)`,
        category: 'reading',
        readingCredit: bonusRead,
      };
    }
    return {
      id: 'workout',
      startMin,
      endMin,
      title: `${dur}m Bonus Reading & Reset`,
      subtitle: `Recovery day · Extra pages (+${dur}m) or light tidy`,
      category: 'reading',
      readingCredit: dur,
    };
  };

  const pushOvernightFinishBlocks = (isLastShiftSunday: boolean) => {
    if (dayRec.homeEarly) {
      const splitMin = dayRec.earlyArrivalMins;
      const bonusReadMins = Math.max(20, Math.round((495 - splitMin) * 0.7));
      blocks.push({
        id: 'overnightShift',
        startMin: 0,
        endMin: splitMin,
        title: isLastShiftSunday
          ? 'Finish Shift 4 of 4 (Left Early)'
          : 'Overnight Shift (Left Early)',
        subtitle: `2:00 AM caffeine cutoff · Home at ${formatMinToShort(
          splitMin
        )}`,
        category: 'work',
        readingCredit: 0,
        supportsHomeEarly: true,
      });
      blocks.push({
        id: 'earlyBonusRead',
        startMin: splitMin,
        endMin: 495,
        title: 'Reading Block 0 & Morning Bo Walk',
        subtitle: `Home early windfall · Quiet pages (+${bonusReadMins}m) & cool walk`,
        category: 'reading',
        readingCredit: bonusReadMins,
        isEarlySplitBlock: true,
      });
    } else {
      blocks.push({
        id: 'overnightShift',
        startMin: 0,
        endMin: 495,
        title: isLastShiftSunday
          ? 'Finishing Night Shift (4 of 4)'
          : 'Finishing Overnight Shift',
        subtitle: '2:00 AM hard caffeine cutoff · 3:00 AM light meal · Home 8:15a',
        category: 'work',
        readingCredit: 0,
        supportsHomeEarly: true,
      });
    }

    blocks.push({
      id: 'postShiftReset',
      startMin: 495,
      endMin: 535,
      title: 'Post-Shift Meal, Bo (10m) & Sleep Stack',
      subtitle: 'Eggs/rice/avocado · Mag, L-Theanine, Apigenin · 15m tidy',
      category: 'routine',
      readingCredit: 0,
    });

    blocks.push({
      id: 'readBed',
      startMin: 535,
      endMin: 570,
      title: 'Read in Bed (35m)',
      subtitle: 'Print / warm e-reader · Zero phone screens',
      category: 'reading',
      readingCredit: 35,
    });
  };

  if (workedPrevNight && worksTonight) {
    archetypeLabel = 'Mid-Stretch Work Night';
    readingTarget = isLiftWorkout(workoutId)
      ? 95
      : workoutId === 'run'
        ? 120
        : 140;

    pushOvernightFinishBlocks(false);

    blocks.push({
      id: 'sleep',
      startMin: 570,
      endMin: 960,
      title: 'Protected Daytime Sleep (6.5h)',
      subtitle: '9:30 AM – 4:00 PM · Blackout room & DND',
      category: 'sleep',
      readingCredit: 0,
    });

    blocks.push({
      id: 'wakeIvBo',
      startMin: 960,
      endMin: 980,
      title: 'Wake, 20oz Liquid IV & Bo (15m)',
      subtitle: 'Hydrate + coffee · Active obedience & impulse drill',
      category: 'routine',
      readingCredit: 0,
      autoFillIV: true,
    });

    blocks.push({
      id: 'readMain',
      startMin: 980,
      endMin: 1040,
      title: 'Main Reading Hour (60m)',
      subtitle: 'Deep focus anchor · Bo crate settle w/ chew',
      category: 'reading',
      readingCredit: 60,
    });

    blocks.push(makeWorkoutBlock(1040, 1085, false));

    blocks.push({
      id: 'dinnerPack',
      startMin: 1085,
      endMin: leaveMin,
      title: 'Shower, Dinner w/ Wife & Pack',
      subtitle: `5m upkeep · Bo final potty & crate · Leave ${leaveLabel}`,
      category: 'routine',
      readingCredit: 0,
    });

    blocks.push({
      id: 'tonightShift',
      startMin: leaveMin,
      endMin: 1440,
      title: `Night Shift (${shiftStartLabel} Start)`,
      subtitle: '9:30 PM main homemade meal · Paperback/Kindle on breaks',
      category: 'work',
      readingCredit: 0,
    });
  } else if (!workedPrevNight && worksTonight) {
    archetypeLabel = 'Shift 1 of 4 · First Night On';
    readingTarget = isLiftWorkout(workoutId)
      ? 95
      : workoutId === 'run'
        ? 120
        : 140;

    blocks.push({
      id: 'offOvernight',
      startMin: 0,
      endMin: 480,
      title: 'Nocturnal Off-Night & Wind-Down',
      subtitle: 'Quiet night · Take Sleep Stack at 7:45 AM',
      category: 'routine',
      readingCredit: 0,
    });

    blocks.push({
      id: 'readBed',
      startMin: 480,
      endMin: 515,
      title: 'Read in Bed (35m)',
      subtitle: '8:00 – 8:35 AM wind-down pages',
      category: 'reading',
      readingCredit: 35,
    });

    blocks.push({
      id: 'sleep',
      startMin: 515,
      endMin: 960,
      title: 'Pre-Stretch Anchored Sleep (7.4h)',
      subtitle: 'Bank full recovery before Night 1 of 4',
      category: 'sleep',
      readingCredit: 0,
    });

    blocks.push({
      id: 'wakeIvBo',
      startMin: 960,
      endMin: 980,
      title: 'Wake, 20oz Liquid IV & Bo (15m)',
      subtitle: 'Hydrate + coffee · Active puppy training',
      category: 'routine',
      readingCredit: 0,
      autoFillIV: true,
    });

    blocks.push({
      id: 'readMain',
      startMin: 980,
      endMin: 1040,
      title: 'Main Reading Hour (60m)',
      subtitle: 'Phone away · Bo crate settle',
      category: 'reading',
      readingCredit: 60,
    });

    blocks.push(makeWorkoutBlock(1040, 1085, false));

    blocks.push({
      id: 'dinnerPack',
      startMin: 1085,
      endMin: leaveMin,
      title: 'Shower, Dinner w/ Wife & Pack',
      subtitle: `Pack shift containers & water · Bo potty · Leave ${leaveLabel}`,
      category: 'routine',
      readingCredit: 0,
    });

    blocks.push({
      id: 'tonightShift',
      startMin: leaveMin,
      endMin: 1440,
      title: `Night Shift 1 of 4 (${shiftStartLabel})`,
      subtitle: '9:30 PM main meal · Steady hydration · 2:00 AM cutoff',
      category: 'work',
      readingCredit: 0,
    });
  } else if (workedPrevNight && !worksTonight) {
    archetypeLabel = 'Post-Shift Off Night';
    readingTarget = 170;

    pushOvernightFinishBlocks(true);

    blocks.push({
      id: 'sleep',
      startMin: 570,
      endMin: 990,
      title: 'Recovery Sleep (7.0h)',
      subtitle: '9:30 AM – 4:30 PM · Clear 4-shift fatigue',
      category: 'sleep',
      readingCredit: 0,
    });

    blocks.push({
      id: 'wakeIvBo',
      startMin: 990,
      endMin: 1020,
      title: 'Wake, 20oz Liquid IV & Bo Walk (25m)',
      subtitle: 'Longer socialization/leash session · No work rush',
      category: 'routine',
      readingCredit: 0,
      autoFillIV: true,
    });

    blocks.push({
      id: 'readMain',
      startMin: 1020,
      endMin: 1095,
      title: 'Deep Reading Block (75m)',
      subtitle: 'Unhurried afternoon focus · Zero 6:45 PM deadline',
      category: 'reading',
      readingCredit: 75,
    });

    if (workoutId !== 'rest') {
      blocks.push(makeWorkoutBlock(1095, 1145, true));
      blocks.push({
        id: 'wifeEvening',
        startMin: 1145,
        endMin: 1260,
        title: 'Unhurried Dinner & Evening w/ Wife',
        subtitle: 'Homemade dinner · Relax & recharge',
        category: 'routine',
        readingCredit: 0,
      });
    } else {
      blocks.push({
        id: 'wifeEvening',
        startMin: 1095,
        endMin: 1260,
        title: 'Unhurried Dinner & Evening w/ Wife',
        subtitle: 'Full recovery rest night · Light household reset',
        category: 'routine',
        readingCredit: 0,
      });
    }

    blocks.push({
      id: 'eveningRead',
      startMin: 1260,
      endMin: 1320,
      title: 'Evening Bonus Reading Hour (60m)',
      subtitle: '9:00 – 10:00 PM cozy off-night session',
      category: 'reading',
      readingCredit: 60,
    });

    blocks.push({
      id: 'lateOff',
      startMin: 1320,
      endMin: 1440,
      title: 'Relaxed Off-Night Open Time',
      subtitle: 'Stay nocturnal-anchored (sleep ~8:00 AM tomorrow)',
      category: 'routine',
      readingCredit: 0,
    });
  } else {
    archetypeLabel = 'Full Night Off';
    readingTarget = 165;

    blocks.push({
      id: 'nocturnalOpen',
      startMin: 0,
      endMin: 435,
      title: 'Quiet Off-Night · Prep / Open Time',
      subtitle: 'Batch chores or reading · Sleep Stack at 7:00 AM',
      category: 'routine',
      readingCredit: 0,
    });

    blocks.push({
      id: 'readBed',
      startMin: 435,
      endMin: 480,
      title: 'Read in Bed (45m)',
      subtitle: '7:15 – 8:00 AM wind-down pages',
      category: 'reading',
      readingCredit: 45,
    });

    blocks.push({
      id: 'sleep',
      startMin: 480,
      endMin: 900,
      title: 'Anchored Off-Day Sleep (7.0h)',
      subtitle: '8:00 AM – 3:00 PM · Keeps circadian rhythm locked',
      category: 'sleep',
      readingCredit: 0,
    });

    blocks.push({
      id: 'wakeIvBo',
      startMin: 900,
      endMin: 930,
      title: 'Wake, 20oz Liquid IV & Bo Training (25m)',
      subtitle: 'Hydrate + coffee · High-focus puppy socialization',
      category: 'routine',
      readingCredit: 0,
      autoFillIV: true,
    });

    blocks.push({
      id: 'readMain',
      startMin: 930,
      endMin: 1005,
      title: 'Main Deep Reading Block (75m)',
      subtitle: 'Peak cognitive clarity · Phone in other room',
      category: 'reading',
      readingCredit: 75,
    });

    blocks.push(makeWorkoutBlock(1005, 1060, true));

    blocks.push({
      id: 'dinnerChores',
      startMin: 1060,
      endMin: 1260,
      title: 'Shower, Dinner w/ Wife & Batch Chores',
      subtitle: 'Laundry / meal prep so workdays stay clutter-free',
      category: 'routine',
      readingCredit: 0,
    });

    blocks.push({
      id: 'eveningRead',
      startMin: 1260,
      endMin: 1305,
      title: 'Evening Reading Session (45m)',
      subtitle: '9:00 – 9:45 PM second deep reading block',
      category: 'reading',
      readingCredit: 45,
    });

    blocks.push({
      id: 'lateOff',
      startMin: 1305,
      endMin: 1440,
      title: 'Off-Night Open Time',
      subtitle: 'Relaxed night · Hydrate steadily',
      category: 'routine',
      readingCredit: 0,
    });
  }

  return {
    blocks,
    workedPrevNight,
    worksTonight,
    workoutId,
    archetypeLabel,
    readingTarget,
  };
};

// ============================================================================
// MAIN COMPONENT — NIGHT SHIFT 365 PWA
// ============================================================================
export default function App() {
  const [now, setNow] = useState<Date>(() => new Date());
  const todayKey = useMemo(() => toLocalDateKey(now), [now]);
  const prevTodayKeyRef = useRef<string>(todayKey);

  const [selectedDate, setSelectedDate] = useState<string>(() =>
    toLocalDateKey(new Date())
  );
  const [calendarOpen, setCalendarOpen] = useState<boolean>(false);
  const [calendarCursor, setCalendarCursor] = useState<{
    year: number;
    month: number;
  }>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [workoutPickerOpen, setWorkoutPickerOpen] = useState<boolean>(false);
  const [showLifts, setShowLifts] = useState<boolean>(false);
  const [bookEditorOpen, setBookEditorOpen] = useState<boolean>(false);
  const [bookDraft, setBookDraft] = useState<string>('');
  const [activeBlockVisible, setActiveBlockVisible] = useState<boolean>(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Gym Rest Countdown Timer (timestamp-backed so brief screen lock stays exact)
  const [restEndMs, setRestEndMs] = useState<number | null>(null);
  const restNotifiedRef = useRef<boolean>(false);

  // PWA Install Prompt state
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean(nav.standalone)
    );
  });
  const [isIosBrowser, setIsIosBrowser] = useState<boolean>(false);
  const [installDismissed, setInstallDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_INSTALL_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const activeBlockRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef<boolean>(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Instant Local Hydration for Per-Day Logs
  const [daysMap, setDaysMap] = useState<Record<string, DayRecord>>(() => {
    try {
      const cached = localStorage.getItem(STORAGE_DAYS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as Record<
          string,
          Partial<DayRecord> & { waterCount?: number }
        >;
        const out: Record<string, DayRecord> = {};
        Object.keys(parsed).forEach((k) => {
          out[k] = normalizeDayRecord(k, parsed[k]);
        });
        return out;
      }
    } catch {
      // Ignore storage error
    }
    const initKey = toLocalDateKey(new Date());
    return { [initKey]: createDefaultDayRecord(initKey) };
  });

  // User Preferences + Books + Lift Weights + Timestamp-backed Reading Timer
  const [prefs, setPrefs] = useState<UserPrefs>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PREFS_KEY);
      if (raw) {
        return normalizePrefs(JSON.parse(raw) as Partial<UserPrefs>);
      }
    } catch {
      // Ignore
    }
    return normalizePrefs();
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  // Detect iOS Safari & Android beforeinstallprompt
  useEffect(() => {
    const ua = window.navigator.userAgent;
    const isIos =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIosBrowser(isIos);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // Real-time 1s clock ticker + visibilitychange + window focus snap
  useEffect(() => {
    const syncClock = () => setNow(new Date());
    const id = window.setInterval(syncClock, 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') syncClock();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', syncClock);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', syncClock);
    };
  }, []);

  // Gym Rest Timer completion chime
  const restRemainingSec = useMemo(() => {
    if (!restEndMs) return 0;
    return Math.max(0, Math.ceil((restEndMs - now.getTime()) / 1000));
  }, [restEndMs, now]);

  useEffect(() => {
    if (restEndMs && restRemainingSec === 0 && !restNotifiedRef.current) {
      restNotifiedRef.current = true;
      playRestCompleteChime();
      showToast('Rest complete — next set!');
      setRestEndMs(null);
    }
  }, [restEndMs, restRemainingSec, showToast]);

  const startRestTimer = (seconds: number) => {
    hapticTap(12);
    restNotifiedRef.current = false;
    const nowMs = Date.now();
    setNow(new Date(nowMs));
    setRestEndMs(nowMs + seconds * 1000);
  };

  const cancelRestTimer = () => {
    hapticTap(8);
    setRestEndMs(null);
  };

  // Seamless Midnight Rollover when Today was selected
  useEffect(() => {
    if (prevTodayKeyRef.current !== todayKey) {
      const oldToday = prevTodayKeyRef.current;
      prevTodayKeyRef.current = todayKey;
      setSelectedDate((curr) => (curr === oldToday ? todayKey : curr));
      const dt = parseLocalDateKey(todayKey);
      setCalendarCursor({ year: dt.getFullYear(), month: dt.getMonth() });
    }
  }, [todayKey]);

  // Persist to localStorage immediately on every update
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DAYS_KEY, JSON.stringify(daysMap));
    } catch {
      // Ignore quota errors
    }
  }, [daysMap]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore quota errors
    }
  }, [prefs]);

  const updatePrefs = useCallback(
    (updater: UserPrefs | ((prev: UserPrefs) => UserPrefs)) => {
      setPrefs((prev) =>
        normalizePrefs(typeof updater === 'function' ? updater(prev) : updater)
      );
    },
    []
  );

  const updateDay = useCallback(
    (
      updater: DayRecord | ((prev: DayRecord) => DayRecord),
      targetKey = selectedDate
    ) => {
      setDaysMap((prev) => {
        const current = normalizeDayRecord(targetKey, prev[targetKey]);
        const updated = normalizeDayRecord(
          targetKey,
          typeof updater === 'function' ? updater(current) : updater
        );
        return { ...prev, [targetKey]: updated };
      });
    },
    [selectedDate]
  );

  // ==========================================================================
  // BACKUP & RESTORE (EXPORT / IMPORT JSON)
  // ==========================================================================
  const handleExportBackup = useCallback(() => {
    hapticTap(12);
    const payload = {
      app: APP_ID,
      exportedAt: new Date().toISOString(),
      version: 5,
      prefs,
      daysMap,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `night-shift-backup-${todayKey}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup file saved.');
  }, [prefs, daysMap, todayKey, showToast]);

  const handleImportBackup = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result)) as {
            daysMap?: Record<
              string,
              Partial<DayRecord> & { waterCount?: number }
            >;
            prefs?: Partial<UserPrefs>;
          };
          if (!parsed || typeof parsed !== 'object' || !parsed.daysMap) {
            showToast('Invalid backup file.');
            return;
          }
          const restoredDays: Record<string, DayRecord> = {};
          Object.keys(parsed.daysMap).forEach((k) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
              restoredDays[k] = normalizeDayRecord(k, parsed.daysMap![k]);
            }
          });
          setDaysMap(restoredDays);
          if (parsed.prefs) {
            setPrefs(normalizePrefs(parsed.prefs));
          }
          hapticTap(20);
          showToast(
            `Restored ${Object.keys(restoredDays).length} day(s) of logs.`
          );
        } catch {
          showToast('Could not read backup file.');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [showToast]
  );

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      setIsStandalone(true);
    }
  };

  const dismissInstallTip = () => {
    setInstallDismissed(true);
    try {
      localStorage.setItem(STORAGE_INSTALL_DISMISSED_KEY, '1');
    } catch {
      // Ignore
    }
  };

  // ==========================================================================
  // COMPUTED SCHEDULE, LIVE CLOCK POSITION & NIGHT-SHIFT CONTEXT
  // ==========================================================================
  const day = useMemo(
    () => normalizeDayRecord(selectedDate, daysMap[selectedDate]),
    [daysMap, selectedDate]
  );

  const selectedPlan = useMemo(
    () => buildDayPlan(selectedDate, daysMap, prefs.shiftStartHour),
    [selectedDate, daysMap, prefs.shiftStartHour]
  );

  const todayPlan = useMemo(
    () => buildDayPlan(todayKey, daysMap, prefs.shiftStartHour),
    [todayKey, daysMap, prefs.shiftStartHour]
  );

  const isViewingToday = selectedDate === todayKey;

  const nowMinutesFloat =
    now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const nowSecondsOfDay =
    now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();

  const activeNowInfo = useMemo(() => {
    const list = todayPlan.blocks;
    const idx = list.findIndex(
      (b) => nowMinutesFloat >= b.startMin && nowMinutesFloat < b.endMin
    );
    const safeIdx = idx === -1 ? list.length - 1 : idx;
    const active = list[safeIdx];
    const tomorrowPlan = buildDayPlan(
      shiftLocalDateKey(todayKey, 1),
      daysMap,
      prefs.shiftStartHour
    );
    const next =
      safeIdx + 1 < list.length ? list[safeIdx + 1] : tomorrowPlan.blocks[0];

    // True full-shift countdown when working tonight past 6:45p / 7:45p
    const isEveningShiftStart = active.id === 'tonightShift';
    const fullShiftEndMin = isEveningShiftStart
      ? 1440 + (tomorrowPlan.blocks[0]?.endMin || 495)
      : active.endMin;

    const durationSec = Math.max(60, (fullShiftEndMin - active.startMin) * 60);
    const elapsedSec = Math.max(0, nowSecondsOfDay - active.startMin * 60);
    const remainingSec = Math.max(0, fullShiftEndMin * 60 - nowSecondsOfDay);
    const pct = Math.min(100, Math.max(0, (elapsedSec / durationSec) * 100));

    // Live 2:00 AM Caffeine Cutoff indicator during active shift
    let caffeineHint: { label: string; isPast: boolean } | null = null;
    if (active.id === 'tonightShift') {
      const secsTo2am = 26 * 3600 - nowSecondsOfDay;
      const hrs = Math.floor(secsTo2am / 3600);
      const mins = Math.floor((secsTo2am % 3600) / 60);
      caffeineHint = {
        label: `Caffeine cutoff in ${hrs}h ${mins}m`,
        isPast: false,
      };
    } else if (active.id === 'overnightShift') {
      if (nowSecondsOfDay < 2 * 3600) {
        const secsTo2am = 2 * 3600 - nowSecondsOfDay;
        const hrs = Math.floor(secsTo2am / 3600);
        const mins = Math.floor((secsTo2am % 3600) / 60);
        caffeineHint = {
          label:
            hrs > 0
              ? `Caffeine cutoff in ${hrs}h ${mins}m`
              : `Caffeine cutoff in ${mins}m`,
          isPast: false,
        };
      } else {
        caffeineHint = {
          label: 'Past 2:00 AM — water only',
          isPast: true,
        };
      }
    }

    return {
      active,
      next: isEveningShiftStart
        ? tomorrowPlan.blocks.find((b) => b.id === 'postShiftReset') || next
        : next,
      remainingSec,
      pct,
      isEveningShiftStart,
      caffeineHint,
    };
  }, [
    todayPlan,
    nowMinutesFloat,
    nowSecondsOfDay,
    todayKey,
    daysMap,
    prefs.shiftStartHour,
  ]);

  // Live Reading Timer (timestamp-backed so phone lock never loses a second)
  const timerElapsedSec = useMemo(() => {
    if (!prefs.activeTimerStartMs) return 0;
    return Math.max(
      0,
      Math.floor((now.getTime() - prefs.activeTimerStartMs) / 1000)
    );
  }, [prefs.activeTimerStartMs, now]);

  const getDayTotalReading = useCallback(
    (dateKey: string): number => {
      const saved = getSavedDayReadingMins(daysMap[dateKey]);
      const liveBonus =
        prefs.activeTimerStartMs && prefs.activeTimerDateKey === dateKey
          ? Math.floor(timerElapsedSec / 60)
          : 0;
      return saved + liveBonus;
    },
    [daysMap, prefs.activeTimerStartMs, prefs.activeTimerDateKey, timerElapsedSec]
  );

  const displayedReadingMins = getDayTotalReading(selectedDate);
  const readingPct = Math.min(
    100,
    Math.round(
      (displayedReadingMins / Math.max(1, selectedPlan.readingTarget)) * 100
    )
  );
  const waterOz = day.waterDots.filter(Boolean).length * 20;

  // ==========================================================================
  // SMART SCROLL TO "NOW" (ONLY IF ACTIVE BLOCK IS BELOW VIEWPORT)
  // ==========================================================================
  const jumpToTodayNow = useCallback(() => {
    hapticTap(8);
    setSelectedDate(todayKey);
    const dt = parseLocalDateKey(todayKey);
    setCalendarCursor({ year: dt.getFullYear(), month: dt.getMonth() });
    setCalendarOpen(false);
    window.setTimeout(() => {
      activeBlockRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 80);
  }, [todayKey]);

  useEffect(() => {
    if (!didInitialScrollRef.current && isViewingToday && activeBlockRef.current) {
      didInitialScrollRef.current = true;
      window.setTimeout(() => {
        const el = activeBlockRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.bottom > window.innerHeight - 24) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
    }
  }, [isViewingToday, selectedPlan.blocks]);

  useEffect(() => {
    if (!isViewingToday || !activeBlockRef.current) return;
    const el = activeBlockRef.current;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setActiveBlockVisible(entries[0].isIntersecting);
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [isViewingToday, activeNowInfo.active.id]);

  // ==========================================================================
  // WEEK STRIP, MONTH CALENDAR, 365-DAY YEARLY STATS & 12-WEEK HEATMAP
  // ==========================================================================
  const weekDays = useMemo(() => {
    const sel = parseLocalDateKey(selectedDate);
    const sunday = new Date(sel);
    sunday.setDate(sel.getDate() - sel.getDay());

    return Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(sunday);
      d.setDate(sunday.getDate() + i);
      const key = toLocalDateKey(d);
      const isWorkN = resolveIsWorkNight(key, daysMap);
      const plan = buildDayPlan(key, daysMap, prefs.shiftStartHour);
      const readMins = getDayTotalReading(key);

      return {
        key,
        letter: ['S', 'M', 'T', 'W', 'T', 'F', 'S'][i],
        dayNum: d.getDate(),
        isWorkN,
        readMins,
        goalMet: readMins >= plan.readingTarget,
      };
    });
  }, [selectedDate, daysMap, prefs.shiftStartHour, getDayTotalReading]);

  const monthDrawerData = useMemo(() => {
    const { year, month } = calendarCursor;
    const first = new Date(year, month, 1, 12, 0, 0, 0);
    const startPad = first.getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    const cells: Array<{
      key: string;
      dayNum: number;
      isWorkN: boolean;
      mins: number;
      goalMet: boolean;
    } | null> = [];
    for (let i = 0; i < startPad; i += 1) cells.push(null);

    let workNightsCount = 0;
    let monthReadMins = 0;

    for (let dNum = 1; dNum <= totalDays; dNum += 1) {
      const dt = new Date(year, month, dNum, 12, 0, 0, 0);
      const key = toLocalDateKey(dt);
      const isWorkN = resolveIsWorkNight(key, daysMap);
      if (isWorkN) workNightsCount += 1;

      const mins = getDayTotalReading(key);
      monthReadMins += mins;
      const plan = buildDayPlan(key, daysMap, prefs.shiftStartHour);

      cells.push({
        key,
        dayNum: dNum,
        isWorkN,
        mins,
        goalMet: mins >= plan.readingTarget,
      });
    }

    // Current streak (>= 30m logged ending today or yesterday)
    let streak = 0;
    let cur = todayKey;
    if (getDayTotalReading(cur) >= 30) {
      while (getDayTotalReading(cur) >= 30) {
        streak += 1;
        cur = shiftLocalDateKey(cur, -1);
      }
    } else {
      cur = shiftLocalDateKey(cur, -1);
      while (getDayTotalReading(cur) >= 30) {
        streak += 1;
        cur = shiftLocalDateKey(cur, -1);
      }
    }

    // Year-to-date 365-day totals for the calendar's year
    const yearPrefix = `${year}-`;
    let yearReadMins = 0;
    let yearDaysLogged = 0;
    Object.keys(daysMap).forEach((k) => {
      if (k.startsWith(yearPrefix)) {
        const m = getDayTotalReading(k);
        yearReadMins += m;
        if (m >= 30) yearDaysLogged += 1;
      }
    });
    const yearBooksFinished = prefs.finishedBooks.filter((b) =>
      b.finishedOn.startsWith(yearPrefix)
    ).length;

    // 12-week (84-day) rolling heatmap ending on todayKey
    const heatmapDays: Array<{ key: string; mins: number; level: number }> = [];
    for (let offset = 83; offset >= 0; offset -= 1) {
      const k = shiftLocalDateKey(todayKey, -offset);
      const mins = getDayTotalReading(k);
      let level = 0;
      if (mins >= 95) level = 3;
      else if (mins >= 45) level = 2;
      else if (mins > 0) level = 1;
      heatmapDays.push({ key: k, mins, level });
    }

    return {
      cells,
      workNightsCount,
      monthHours: (monthReadMins / 60).toFixed(1),
      streak,
      yearHours: (yearReadMins / 60).toFixed(1),
      yearDaysLogged,
      yearBooksFinished,
      heatmapDays,
    };
  }, [
    calendarCursor,
    daysMap,
    prefs.shiftStartHour,
    prefs.finishedBooks,
    getDayTotalReading,
    todayKey,
  ]);

  const displayedMonthLabel = useMemo(() => {
    const dt = calendarOpen
      ? new Date(calendarCursor.year, calendarCursor.month, 1, 12, 0, 0)
      : parseLocalDateKey(selectedDate);
    return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }, [calendarOpen, calendarCursor, selectedDate]);

  // ==========================================================================
  // INTERACTION HANDLERS
  // ==========================================================================
  const handleToggleTimer = (forDateKey = selectedDate) => {
    hapticTap(15);
    if (prefs.activeTimerStartMs) {
      const elapsedSec = Math.max(
        0,
        Math.floor((Date.now() - prefs.activeTimerStartMs) / 1000)
      );
      const minsToLog = Math.max(1, Math.round(elapsedSec / 60));
      const logKey = prefs.activeTimerDateKey || todayKey;
      updatePrefs((p) => ({
        ...p,
        activeTimerStartMs: null,
        activeTimerDateKey: null,
      }));
      if (elapsedSec >= 15) {
        updateDay(
          (prev) => ({
            ...prev,
            manualReadingMins: (prev.manualReadingMins || 0) + minsToLog,
          }),
          logKey
        );
        showToast(`Logged +${minsToLog}m reading.`);
      } else {
        showToast('Timer under 15s discarded.');
      }
    } else {
      updatePrefs((p) => ({
        ...p,
        activeTimerStartMs: Date.now(),
        activeTimerDateKey: forDateKey,
      }));
    }
  };

  const handleDiscardTimer = () => {
    hapticTap(10);
    updatePrefs((p) => ({
      ...p,
      activeTimerStartMs: null,
      activeTimerDateKey: null,
    }));
    showToast('Reading timer discarded.');
  };

  const adjustReading = (delta: number) => {
    hapticTap(8);
    updateDay((prev) => {
      const blockCredits = Object.values(prev.blockReadingCredits || {}).reduce(
        (a, b) => a + (Number(b) || 0),
        0
      );
      const currentTotal = Math.max(
        0,
        (prev.manualReadingMins || 0) + blockCredits
      );
      const nextTotal = Math.max(0, currentTotal + delta);
      return {
        ...prev,
        manualReadingMins: nextTotal - blockCredits,
      };
    });
  };

  const toggleWaterDot = (idx: number) => {
    hapticTap(10);
    updateDay((prev) => {
      const nextDots = [...prev.waterDots];
      nextDots[idx] = !nextDots[idx];
      return { ...prev, waterDots: nextDots };
    });
  };

  const toggleBlockCheck = (block: ScheduleBlock) => {
    hapticTap(12);
    updateDay((prev) => {
      const nextChecked = !prev.checkedIds[block.id];
      const checkedIds = { ...prev.checkedIds, [block.id]: nextChecked };
      const blockReadingCredits = { ...(prev.blockReadingCredits || {}) };
      const waterDots = [...prev.waterDots];

      if (block.autoFillIV && nextChecked) {
        waterDots[0] = true;
      }

      if (block.readingCredit > 0) {
        if (nextChecked) {
          blockReadingCredits[block.id] = block.readingCredit;
        } else {
          delete blockReadingCredits[block.id];
        }
      }

      // Reconcile manualReadingMins so unchecking a block never leaves negative debt
      const newBlockSum = Object.values(blockReadingCredits).reduce(
        (a, b) => a + (Number(b) || 0),
        0
      );
      const safeManual = Math.max(-newBlockSum, prev.manualReadingMins || 0);

      return {
        ...prev,
        checkedIds,
        blockReadingCredits,
        manualReadingMins: safeManual,
        waterDots,
      };
    });
  };

  const toggleLiftCheck = (workoutKey: LiftWorkoutId, idx: number) => {
    hapticTap(10);
    const key = `${workoutKey}-${idx}`;
    updateDay((prev) => {
      const liftChecks = { ...prev.liftChecks, [key]: !prev.liftChecks[key] };
      const total = WORKOUT_DETAILS[workoutKey].lifts.length;
      const allChecked = Array.from({ length: total }).every(
        (_, i) => liftChecks[`${workoutKey}-${i}`]
      );
      return {
        ...prev,
        liftChecks,
        checkedIds: {
          ...prev.checkedIds,
          workout: allChecked ? true : prev.checkedIds.workout,
        },
      };
    });
  };

  const updateLiftWeight = (workoutKey: LiftWorkoutId, idx: number, value: string) => {
    const key = `${workoutKey}-${idx}`;
    updatePrefs((p) => ({
      ...p,
      liftWeights: {
        ...p.liftWeights,
        [key]: value,
      },
    }));
  };

  const toggleShiftOverrideForSelected = () => {
    hapticTap(10);
    const currentlyWork = selectedPlan.worksTonight;
    const rosterDefault = getRosterDefaultIsWorkNight(selectedDate);
    const desired = !currentlyWork;
    updateDay((prev) => ({
      ...prev,
      shiftOverride: desired === rosterDefault ? null : desired ? 'N' : 'OFF',
    }));
  };

  const selectWorkoutForSelected = (nextId: WorkoutId) => {
    hapticTap(10);
    const defaultId = getDefaultWorkoutForDate(selectedDate);
    updateDay((prev) => ({
      ...prev,
      workoutOverride: nextId === defaultId ? null : nextId,
    }));
    setWorkoutPickerOpen(false);
  };

  const toggleHomeEarly = (targetKey = selectedDate) => {
    hapticTap(12);
    updateDay((prev) => {
      const turningOn = !prev.homeEarly;
      let arrival = prev.earlyArrivalMins || 360;
      if (turningOn && targetKey === todayKey) {
        const curMins = now.getHours() * 60 + now.getMinutes();
        if (curMins >= 300 && curMins <= 450) {
          arrival = Math.round(curMins / 15) * 15;
        }
      }
      return {
        ...prev,
        homeEarly: turningOn,
        earlyArrivalMins: arrival,
      };
    }, targetKey);
  };

  const stepEarlyArrival = (deltaMins: number) => {
    hapticTap(8);
    updateDay((prev) => ({
      ...prev,
      earlyArrivalMins: Math.max(
        300,
        Math.min(450, (prev.earlyArrivalMins || 360) + deltaMins)
      ),
    }));
  };

  const saveCurrentBook = () => {
    const trimmed = bookDraft.trim();
    updatePrefs((p) => ({ ...p, currentBook: trimmed }));
    setBookEditorOpen(false);
    if (trimmed) showToast('Updated current book.');
  };

  const markBookFinished = () => {
    const title = (bookDraft.trim() || prefs.currentBook.trim());
    if (!title) return;
    hapticTap(20);
    updatePrefs((p) => ({
      ...p,
      currentBook: '',
      finishedBooks: [
        { title, finishedOn: todayKey },
        ...p.finishedBooks,
      ],
    }));
    setBookDraft('');
    setBookEditorOpen(false);
    showToast(`Finished "${title}"!`);
  };

  const selectDate = (dateKey: string) => {
    hapticTap(6);
    setSelectedDate(dateKey);
    const dt = parseLocalDateKey(dateKey);
    setCalendarCursor({ year: dt.getFullYear(), month: dt.getMonth() });
    setCalendarOpen(false);
    setWorkoutPickerOpen(false);
  };

  const stepWeek = (deltaWeeks: number) => {
    hapticTap(6);
    const nextKey = shiftLocalDateKey(selectedDate, deltaWeeks * 7);
    setSelectedDate(nextKey);
    const dt = parseLocalDateKey(nextKey);
    setCalendarCursor({ year: dt.getFullYear(), month: dt.getMonth() });
  };

  const currentWorkoutOption =
    WORKOUT_OPTIONS.find((w) => w.id === selectedPlan.workoutId) ||
    WORKOUT_OPTIONS[0];

  const todayRecord = useMemo(
    () => normalizeDayRecord(todayKey, daysMap[todayKey]),
    [todayKey, daysMap]
  );

  const showInstallBanner =
    !isStandalone && !installDismissed && (Boolean(deferredPrompt) || isIosBrowser);

  const currentYearBooks = useMemo(() => {
    const prefix = `${now.getFullYear()}-`;
    return prefs.finishedBooks.filter((b) => b.finishedOn.startsWith(prefix))
      .length;
  }, [prefs.finishedBooks, now]);

  // ==========================================================================
  // RENDER — SINGLE CALM DARK SCREEN
  // ==========================================================================
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex justify-center font-sans antialiased selection:bg-amber-500/30">
      <div className="w-full max-w-md safe-bottom flex flex-col">
        {/* ================================================================== */}
        {/* 1. STICKY HEADER + 4-ON / 3-OFF ROSTER CALENDAR                    */}
        {/* ================================================================== */}
        <header className="sticky top-0 z-30 bg-slate-950/95 backdrop-blur-md border-b border-slate-800/80 px-4 safe-top pb-2.5">
          {/* Row 1: Personalized Title + Live Clock + Today Shift Pill */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold tracking-tight text-slate-100 truncate">
                Giovanni
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide border ${
                  todayPlan.worksTonight
                    ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                    : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                }`}
              >
                {todayPlan.worksTonight ? 'Tonight: N' : 'Tonight: OFF'}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Persistent live read-timer pill when viewing another day */}
              {prefs.activeTimerStartMs && !isViewingToday && (
                <button
                  type="button"
                  onClick={() => handleToggleTimer(prefs.activeTimerDateKey || todayKey)}
                  className="px-2 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-200 text-[11px] font-semibold tabular-nums flex items-center gap-1 active:scale-95 transition"
                  title="Tap to stop and log reading timer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>{formatStopwatch(timerElapsedSec)}</span>
                </button>
              )}

              {!isViewingToday && (
                <button
                  type="button"
                  onClick={jumpToTodayNow}
                  className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[11px] font-semibold hover:bg-amber-500/25 active:scale-95 transition"
                >
                  Today
                </button>
              )}

              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-xs font-semibold tabular-nums text-slate-200">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                <span>{formatClockTime(now)}</span>
              </div>
            </div>
          </div>

          {/* Row 2: Clickable Month Drawer Toggle + Archetype Subtitle */}
          <div className="mt-1.5 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                hapticTap(8);
                if (!calendarOpen) {
                  const dt = parseLocalDateKey(selectedDate);
                  setCalendarCursor({
                    year: dt.getFullYear(),
                    month: dt.getMonth(),
                  });
                }
                setCalendarOpen((v) => !v);
              }}
              className="flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-amber-300 transition py-0.5"
            >
              <span>{displayedMonthLabel}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                  calendarOpen ? 'rotate-180 text-amber-400' : ''
                }`}
              />
            </button>

            <span className="text-[11px] font-medium text-slate-400">
              {selectedPlan.archetypeLabel}
            </span>
          </div>

          {/* Row 3: 7-Day Week Strip (Sun–Sat) with Roster N / off Tags */}
          <div className="mt-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepWeek(-1)}
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-200 hover:bg-slate-900 active:scale-90 transition"
              aria-label="Previous week"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="grid grid-cols-7 gap-1 flex-1">
              {weekDays.map((wd) => {
                const isToday = wd.key === todayKey;
                const isSelected = wd.key === selectedDate;

                return (
                  <button
                    key={wd.key}
                    type="button"
                    onClick={() => selectDate(wd.key)}
                    className={`py-1.5 rounded-xl flex flex-col items-center justify-center transition active:scale-95 ${
                      isSelected
                        ? 'bg-slate-100 text-slate-950 font-bold shadow-sm'
                        : isToday
                          ? 'bg-slate-900 text-amber-300 ring-1 ring-amber-400/50'
                          : 'text-slate-400 hover:bg-slate-900/70 hover:text-slate-200'
                    }`}
                  >
                    <span
                      className={`text-[9px] uppercase font-semibold ${
                        isSelected ? 'text-slate-600' : 'text-slate-500'
                      }`}
                    >
                      {wd.letter}
                    </span>
                    <span className="text-xs tabular-nums font-bold leading-tight mt-0.5">
                      {wd.dayNum}
                    </span>

                    <div className="flex items-center gap-1 mt-1">
                      <span
                        className={`text-[9px] font-bold leading-none px-1 py-0.5 rounded ${
                          wd.isWorkN
                            ? isSelected
                              ? 'bg-sky-600 text-white'
                              : 'bg-sky-500/20 text-sky-300'
                            : isSelected
                              ? 'text-slate-500'
                              : 'text-slate-600'
                        }`}
                      >
                        {wd.isWorkN ? 'N' : 'off'}
                      </span>
                      {wd.readMins > 0 && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            wd.goalMet
                              ? isSelected
                                ? 'bg-emerald-600'
                                : 'bg-emerald-400'
                              : isSelected
                                ? 'bg-amber-600'
                                : 'bg-amber-400'
                          }`}
                        />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => stepWeek(1)}
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-200 hover:bg-slate-900 active:scale-90 transition"
              aria-label="Next week"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Expandable Full Month Roster, 365-Day Heatmap & Device Backup Drawer */}
          {calendarOpen && (
            <div className="mt-3 pt-3 border-t border-slate-800/80 max-h-[72vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-2 px-1">
                <button
                  type="button"
                  onClick={() =>
                    setCalendarCursor((c) => {
                      const d = new Date(c.year, c.month - 1, 1);
                      return { year: d.getFullYear(), month: d.getMonth() };
                    })
                  }
                  className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white active:scale-95"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[11px] font-medium text-slate-400">
                  Wed–Sat <span className="text-sky-300 font-bold">N</span> ·
                  Sun–Tue <span className="text-slate-400">off</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCalendarCursor((c) => {
                      const d = new Date(c.year, c.month + 1, 1);
                      return { year: d.getFullYear(), month: d.getMonth() };
                    })
                  }
                  className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white active:scale-95"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center mb-1">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <span
                    key={d}
                    className="text-[10px] font-medium text-slate-500"
                  >
                    {d}
                  </span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {monthDrawerData.cells.map((cell, idx) => {
                  if (!cell) return <div key={`pad-${idx}`} className="h-11" />;
                  const isToday = cell.key === todayKey;
                  const isSelected = cell.key === selectedDate;

                  return (
                    <button
                      key={cell.key}
                      type="button"
                      onClick={() => selectDate(cell.key)}
                      className={`h-11 rounded-xl border flex flex-col items-center justify-center transition active:scale-95 ${
                        isSelected
                          ? 'bg-slate-100 border-slate-100 text-slate-950 font-bold'
                          : isToday
                            ? 'bg-slate-900 border-amber-400/70 text-amber-200'
                            : cell.isWorkN
                              ? 'bg-sky-950/25 border-sky-500/20 text-slate-200 hover:bg-slate-900'
                              : 'bg-slate-900/40 border-slate-800/60 text-slate-400 hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-xs tabular-nums leading-none font-semibold">
                          {cell.dayNum}
                        </span>
                        {cell.mins > 0 && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              cell.goalMet ? 'bg-emerald-400' : 'bg-amber-400'
                            }`}
                          />
                        )}
                      </div>
                      <span
                        className={`text-[9px] font-bold mt-1 leading-none ${
                          isSelected
                            ? cell.isWorkN
                              ? 'text-sky-700'
                              : 'text-slate-500'
                            : cell.isWorkN
                              ? 'text-sky-300'
                              : 'text-slate-600'
                        }`}
                      >
                        {cell.isWorkN ? 'N' : 'off'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Monthly Stats */}
              <div className="mt-3 grid grid-cols-3 gap-2 bg-slate-900/90 border border-slate-800 rounded-xl p-2 text-center">
                <div>
                  <div className="text-[10px] text-slate-400">Work Nights</div>
                  <div className="text-xs font-bold text-sky-300 mt-0.5">
                    {monthDrawerData.workNightsCount} shifts
                  </div>
                </div>
                <div className="border-x border-slate-800">
                  <div className="text-[10px] text-slate-400">Month Read</div>
                  <div className="text-xs font-bold text-slate-100 mt-0.5">
                    {monthDrawerData.monthHours} hrs
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Read Streak</div>
                  <div className="text-xs font-bold text-amber-300 flex items-center justify-center gap-1 mt-0.5">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    <span>{monthDrawerData.streak}d</span>
                  </div>
                </div>
              </div>

              {/* 365-Day Yearly Summary & 12-Week Reading Heatmap */}
              <div className="mt-2.5 bg-slate-900/70 border border-slate-800 rounded-xl p-2.5">
                <div className="flex items-center justify-between text-[11px] mb-2">
                  <span className="font-semibold text-slate-300">
                    {calendarCursor.year} Reading · {monthDrawerData.yearHours}h
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {monthDrawerData.yearDaysLogged}d active ·{' '}
                    {monthDrawerData.yearBooksFinished} book
                    {monthDrawerData.yearBooksFinished === 1 ? '' : 's'}
                  </span>
                </div>
                <div
                  className="grid gap-1"
                  style={{ gridTemplateColumns: 'repeat(14, minmax(0, 1fr))' }}
                  title="Last 84 days of reading consistency"
                >
                  {monthDrawerData.heatmapDays.map((hd) => (
                    <button
                      key={hd.key}
                      type="button"
                      onClick={() => selectDate(hd.key)}
                      title={`${hd.key}: ${hd.mins}m`}
                      className={`h-2.5 rounded-[3px] transition ${
                        hd.level === 3
                          ? 'bg-emerald-400'
                          : hd.level === 2
                            ? 'bg-amber-400'
                            : hd.level === 1
                              ? 'bg-amber-500/40'
                              : 'bg-slate-800/90'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* On-Device Backup & Restore Row */}
              <div className="mt-2.5 flex items-center justify-between gap-2 pb-1">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-semibold text-slate-300 flex items-center justify-center gap-1.5 active:scale-95 transition"
                >
                  <Download className="w-3.5 h-3.5 text-amber-400" />
                  <span>Backup Logs</span>
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-semibold text-slate-300 flex items-center justify-center gap-1.5 active:scale-95 transition"
                >
                  <Upload className="w-3.5 h-3.5 text-sky-400" />
                  <span>Restore Backup</span>
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportBackup}
                  className="hidden"
                />
              </div>
            </div>
          )}
        </header>

        {/* ================================================================== */}
        {/* MAIN SINGLE-SCREEN CONTENT                                         */}
        {/* ================================================================== */}
        <main className="px-4 pt-3.5 flex flex-col gap-3">
          {/* Dismissible Mobile Browser Install Tip (vanishes when installed) */}
          {showInstallBanner && (
            <section className="rounded-2xl bg-slate-900/90 border border-sky-500/30 px-3.5 py-2.5 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
                <p className="text-xs text-slate-300 leading-snug">
                  {deferredPrompt ? (
                    <span>
                      Install Night Shift 365 to your home screen for offline use.
                    </span>
                  ) : (
                    <span>
                      Tap <span className="font-semibold text-slate-100">Share</span> →{' '}
                      <span className="font-semibold text-slate-100">
                        Add to Home Screen
                      </span>{' '}
                      for full-screen offline mode.
                    </span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {deferredPrompt && (
                  <button
                    type="button"
                    onClick={handleInstallClick}
                    className="px-2.5 py-1 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-200 text-xs font-semibold active:scale-95 transition"
                  >
                    Install
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismissInstallTip}
                  className="p-1 rounded-lg text-slate-500 hover:text-slate-200"
                  aria-label="Dismiss install tip"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          )}

          {/* ================================================================ */}
          {/* 2. LIVE "RIGHT NOW" CARD (WHEN VIEWING TODAY)                    */}
          {/* ================================================================ */}
          {isViewingToday && (
            <section className="rounded-2xl bg-slate-900/95 border border-amber-500/30 p-3.5 shadow-lg shadow-black/25">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold tracking-wider text-amber-300 uppercase shrink-0">
                    NOW
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums truncate">
                    {activeNowInfo.isEveningShiftStart
                      ? `${formatMinToShort(activeNowInfo.active.startMin)} – 8:15a`
                      : formatMinToRange(
                          activeNowInfo.active.startMin,
                          activeNowInfo.active.endMin
                        )}
                  </span>
                </div>

                <span className="text-xs font-semibold tabular-nums text-amber-300 shrink-0 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-xl">
                  {formatCountdown(activeNowInfo.remainingSec)}
                </span>
              </div>

              <h2 className="text-sm font-bold text-slate-100 mt-1.5 leading-snug">
                {activeNowInfo.active.title}
              </h2>

              <div className="mt-2.5 h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-400 to-emerald-400 rounded-full transition-all duration-700"
                  style={{ width: `${activeNowInfo.pct.toFixed(1)}%` }}
                />
              </div>

              {/* Live 2:00 AM Caffeine Cutoff Guardrail during active shift */}
              {activeNowInfo.caffeineHint && (
                <div
                  className={`mt-2 px-2.5 py-1 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 ${
                    activeNowInfo.caffeineHint.isPast
                      ? 'bg-sky-500/10 border-sky-500/25 text-sky-300'
                      : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                  }`}
                >
                  <Coffee className="w-3.5 h-3.5 shrink-0" />
                  <span>{activeNowInfo.caffeineHint.label}</span>
                </div>
              )}

              <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-slate-400 truncate flex-1 min-w-[120px]">
                  <span className="text-slate-500">Next:</span>{' '}
                  <span className="text-slate-300 font-medium">
                    {activeNowInfo.next.title}
                  </span>
                </p>

                <div className="flex items-center gap-1.5 shrink-0">
                  {todayPlan.workedPrevNight && nowMinutesFloat < 495 && (
                    <button
                      type="button"
                      onClick={() => toggleHomeEarly(todayKey)}
                      className={`px-2.5 py-1 rounded-xl border text-xs font-semibold flex items-center gap-1 active:scale-95 transition ${
                        todayRecord.homeEarly
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300'
                      }`}
                    >
                      <Home className="w-3.5 h-3.5" />
                      <span>
                        {todayRecord.homeEarly
                          ? `Home ${formatMinToShort(
                              todayRecord.earlyArrivalMins
                            )}`
                          : 'Home Early'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleToggleTimer(todayKey)}
                    className={`px-2.5 py-1 rounded-xl border text-xs font-semibold flex items-center gap-1 active:scale-95 transition ${
                      prefs.activeTimerStartMs
                        ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                        : 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25'
                    }`}
                  >
                    {prefs.activeTimerStartMs ? (
                      <>
                        <Square className="w-3 h-3 fill-current" />
                        <span className="tabular-nums">
                          +Log {formatStopwatch(timerElapsedSec)}
                        </span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        <span>Read Timer</span>
                      </>
                    )}
                  </button>

                  {prefs.activeTimerStartMs && (
                    <button
                      type="button"
                      onClick={handleDiscardTimer}
                      className="p-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 hover:text-rose-300 active:scale-95 transition"
                      title="Discard running timer without logging"
                      aria-label="Discard reading timer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* ================================================================ */}
          {/* 3. TWO COMPACT METRIC CARDS: READING & WATER                     */}
          {/* ================================================================ */}
          <section className="grid grid-cols-2 gap-3">
            {/* Reading Priority Card */}
            <div className="bg-slate-900/80 border border-slate-800/90 rounded-2xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-400">
                  Reading
                </span>
                {!isViewingToday && (
                  <button
                    type="button"
                    onClick={() => handleToggleTimer(selectedDate)}
                    className="text-[10px] font-semibold text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-lg"
                  >
                    {prefs.activeTimerStartMs &&
                    prefs.activeTimerDateKey === selectedDate
                      ? `+Log ${formatStopwatch(timerElapsedSec)}`
                      : 'Timer'}
                  </button>
                )}
                {isViewingToday && (
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {readingPct}%
                  </span>
                )}
              </div>

              <div className="mt-1.5 mb-2">
                <div className="flex items-baseline gap-1">
                  <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-100">
                    {displayedReadingMins}
                  </span>
                  <span className="text-xs font-medium text-slate-500 tabular-nums">
                    / {selectedPlan.readingTarget}m
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full bg-slate-950 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      readingPct >= 100 ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                    style={{ width: `${readingPct}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => adjustReading(-15)}
                  className="py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-200 active:scale-95 transition flex items-center justify-center gap-0.5 text-xs font-medium"
                >
                  <Minus className="w-3 h-3" />
                  <span>15m</span>
                </button>
                <button
                  type="button"
                  onClick={() => adjustReading(15)}
                  className="py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25 active:scale-95 transition flex items-center justify-center gap-0.5 text-xs font-semibold"
                >
                  <Plus className="w-3 h-3" />
                  <span>15m</span>
                </button>
              </div>
            </div>

            {/* Water + Liquid IV Card (5 x 20oz = 100oz) */}
            <div className="bg-slate-900/80 border border-slate-800/90 rounded-2xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-sky-400 flex items-center gap-1">
                  <Droplets className="w-3.5 h-3.5" />
                  <span>Water</span>
                </span>
                <span className="text-[11px] text-slate-400 font-medium tabular-nums">
                  {monthDrawerData.streak}d streak
                </span>
              </div>

              <div className="my-2 flex items-baseline gap-1">
                <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-100">
                  {waterOz}
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  / 100 oz
                </span>
              </div>

              <div className="flex items-center justify-between gap-1">
                {[0, 1, 2, 3, 4].map((idx) => {
                  const filled = day.waterDots[idx];
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleWaterDot(idx)}
                      className={`w-8 h-8 rounded-full border text-[10px] font-bold transition active:scale-90 flex items-center justify-center ${
                        filled
                          ? 'bg-sky-500/25 border-sky-400 text-sky-200 shadow-sm shadow-sky-500/20'
                          : 'bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300'
                      }`}
                      title={
                        idx === 0
                          ? 'Wake-up 20oz + Liquid IV'
                          : `20oz Water #${idx + 1}`
                      }
                    >
                      {idx === 0 ? 'IV' : '20'}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ================================================================ */}
          {/* 3B. SLIM CURRENTLY READING BAR                                   */}
          {/* ================================================================ */}
          <section className="rounded-2xl bg-slate-900/75 border border-slate-800/80 px-3.5 py-2">
            {!bookEditorOpen ? (
              <button
                type="button"
                onClick={() => {
                  setBookDraft(prefs.currentBook);
                  setBookEditorOpen(true);
                }}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span
                    className={`text-xs truncate ${
                      prefs.currentBook
                        ? 'font-semibold text-slate-200'
                        : 'text-slate-500'
                    }`}
                  >
                    {prefs.currentBook || 'Set current book…'}
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-slate-400 bg-slate-950 border border-slate-800 px-2 py-0.5 rounded-lg shrink-0 flex items-center gap-1">
                  <Award className="w-3 h-3 text-amber-400" />
                  <span>{currentYearBooks} read</span>
                </span>
              </button>
            ) : (
              <div className="flex flex-col gap-2 py-0.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={bookDraft}
                    onChange={(e) => setBookDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveCurrentBook();
                    }}
                    placeholder="What are you reading right now?"
                    autoFocus
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={saveCurrentBook}
                    className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-semibold active:scale-95"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setBookEditorOpen(false)}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-slate-200"
                    aria-label="Cancel book edit"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {(bookDraft.trim() || prefs.currentBook.trim()) && (
                  <button
                    type="button"
                    onClick={markBookFinished}
                    className="w-full py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Mark Book Finished (+1 for {now.getFullYear()})</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* ================================================================ */}
          {/* 4. COMPACT DAY CONTROLS STRIP + 1-TAP WORKOUT PICKER             */}
          {/* ================================================================ */}
          <section className="flex flex-col gap-2">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={toggleShiftOverrideForSelected}
                className={`py-2 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition ${
                  selectedPlan.worksTonight
                    ? 'bg-sky-500/15 border-sky-400/35 text-sky-200'
                    : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                }`}
                title="Tap to override tonight's shift (PTO / swap)"
              >
                {selectedPlan.worksTonight ? (
                  <>
                    <Moon className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    <span className="truncate">Work (N)</span>
                  </>
                ) : (
                  <>
                    <Sun className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                    <span className="truncate">Night Off</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticTap(8);
                  setWorkoutPickerOpen((v) => !v);
                }}
                className={`py-2 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1 active:scale-95 transition ${
                  workoutPickerOpen
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                    : 'bg-slate-900 border-slate-800 hover:border-slate-700 text-slate-200'
                }`}
                title="Tap to choose today's workout mode"
              >
                <span className="truncate">{currentWorkoutOption.label}</span>
                <ChevronDown
                  className={`w-3 h-3 text-slate-400 transition-transform ${
                    workoutPickerOpen ? 'rotate-180 text-amber-300' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticTap(10);
                  updatePrefs((p) => ({
                    ...p,
                    shiftStartHour: p.shiftStartHour === 19 ? 20 : 19,
                  }));
                }}
                className="py-2 px-2.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-semibold text-slate-300 flex items-center justify-center gap-1 active:scale-95 transition"
                title="Toggle 7:00 PM (leave 6:45p) vs 8:00 PM (20:00 roster)"
              >
                <span>
                  {prefs.shiftStartHour === 19 ? '7p Start' : '8p Start'}
                </span>
              </button>
            </div>

            {/* 1-Tap Workout Selector Grid */}
            {workoutPickerOpen && (
              <div className="grid grid-cols-3 gap-1.5 p-2 rounded-2xl bg-slate-900/95 border border-slate-800">
                {WORKOUT_OPTIONS.map((opt) => {
                  const selected = opt.id === selectedPlan.workoutId;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => selectWorkoutForSelected(opt.id)}
                      className={`py-1.5 px-2 rounded-xl text-xs font-semibold border transition active:scale-95 ${
                        selected
                          ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* ================================================================ */}
          {/* 5. 24-HOUR CHRONOLOGICAL CHECKLIST TIMELINE                      */}
          {/* ================================================================ */}
          <section className="flex flex-col gap-2 pt-0.5">
            {selectedPlan.blocks.map((block) => {
              const checked = Boolean(day.checkedIds[block.id]);
              const isActiveNow =
                isViewingToday &&
                nowMinutesFloat >= block.startMin &&
                nowMinutesFloat < block.endMin;
              const isPastToday =
                isViewingToday && nowMinutesFloat >= block.endMin;

              const pctWithinBlock = isActiveNow
                ? Math.min(
                    100,
                    Math.max(
                      2,
                      ((nowMinutesFloat - block.startMin) /
                        Math.max(1, block.endMin - block.startMin)) *
                        100
                    )
                  )
                : 0;

              const isReading = block.category === 'reading';
              const isLift = block.category === 'lift';

              return (
                <div
                  key={block.id}
                  ref={isActiveNow ? activeBlockRef : null}
                  className={`relative rounded-2xl border transition overflow-hidden ${
                    isActiveNow
                      ? 'bg-slate-900 border-amber-400/60 ring-1 ring-amber-400/20 shadow-md shadow-black/30'
                      : checked
                        ? 'bg-slate-900/35 border-slate-800/60 opacity-65'
                        : isPastToday
                          ? 'bg-slate-900/50 border-slate-800/70 opacity-80'
                          : isReading
                            ? 'bg-slate-900/85 border-amber-500/20 hover:border-amber-500/35'
                            : 'bg-slate-900/80 border-slate-800/90 hover:border-slate-700'
                  }`}
                >
                  {/* Clean non-overlapping Left-Edge Progress Track for Active Block */}
                  {isActiveNow && (
                    <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-1 bg-slate-800">
                      <div
                        className="w-full bg-gradient-to-b from-amber-400 to-rose-500 transition-all duration-700"
                        style={{ height: `${pctWithinBlock.toFixed(1)}%` }}
                      />
                    </div>
                  )}

                  <div className="px-3.5 py-3 flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => toggleBlockCheck(block)}
                      className="flex items-start gap-3 flex-1 text-left min-w-0"
                    >
                      <div
                        className={`w-5 h-5 mt-0.5 rounded-full border flex items-center justify-center shrink-0 transition ${
                          checked
                            ? 'bg-emerald-500 border-emerald-500 text-slate-950'
                            : isActiveNow
                              ? 'border-amber-400 bg-slate-950'
                              : isReading
                                ? 'border-amber-500/50 bg-slate-950'
                                : 'border-slate-700 bg-slate-950'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[11px] font-semibold tabular-nums ${
                              isActiveNow ? 'text-amber-300' : 'text-slate-400'
                            }`}
                          >
                            {formatMinToRange(block.startMin, block.endMin)}
                          </span>
                          {isActiveNow && (
                            <span className="text-[9px] font-bold tabular-nums text-rose-200 bg-rose-500/20 border border-rose-500/40 px-1.5 py-0.5 rounded-full">
                              LIVE · {Math.round(pctWithinBlock)}%
                            </span>
                          )}
                          {block.readingCredit > 0 && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                                checked
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              +{block.readingCredit}m read
                            </span>
                          )}
                          {block.autoFillIV && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-300">
                              +20oz IV
                            </span>
                          )}
                        </div>

                        <div
                          className={`text-sm font-semibold mt-0.5 ${
                            checked
                              ? 'line-through text-slate-500'
                              : 'text-slate-100'
                          }`}
                        >
                          {block.title}
                        </div>

                        <p
                          className={`text-xs mt-0.5 ${
                            checked ? 'text-slate-600' : 'text-slate-400'
                          }`}
                        >
                          {block.subtitle}
                        </p>
                      </div>
                    </button>

                    {block.supportsHomeEarly && (
                      <button
                        type="button"
                        onClick={() => toggleHomeEarly(selectedDate)}
                        className={`px-2.5 py-1 rounded-xl border text-[11px] font-semibold shrink-0 active:scale-95 transition ${
                          day.homeEarly
                            ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                            : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-emerald-500/40'
                        }`}
                      >
                        {day.homeEarly ? 'Reset' : 'Home Early'}
                      </button>
                    )}

                    {block.isEarlySplitBlock && (
                      <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-xl px-1.5 py-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => stepEarlyArrival(-15)}
                          className="p-0.5 text-slate-400 hover:text-white"
                          title="Earlier by 15m"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="text-[11px] font-semibold tabular-nums text-emerald-300 px-0.5">
                          {formatMinToShort(day.earlyArrivalMins)}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepEarlyArrival(15)}
                          className="p-0.5 text-slate-400 hover:text-white"
                          title="Later by 15m"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {isLift && (
                      <button
                        type="button"
                        onClick={() => {
                          hapticTap(8);
                          setShowLifts((v) => !v);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-slate-300 hover:text-slate-100 flex items-center gap-1 shrink-0 active:scale-95 transition"
                      >
                        <span>{showLifts ? 'Hide' : 'Show lifts'}</span>
                        {showLifts ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  {/* Collapsible Lift Checklist + Weight Memory + Rest Timer */}
                  {isLift && showLifts && block.workoutKey && (
                    <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-800/80 space-y-2 bg-slate-950/40">
                      {/* Built-in Heavy-Set Rest Timer Bar */}
                      <div className="flex items-center justify-between gap-2 bg-slate-900/90 border border-slate-800 rounded-xl px-2.5 py-1.5">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                          <Timer className="w-3.5 h-3.5 text-sky-400" />
                          {restEndMs ? (
                            <span className="tabular-nums text-amber-300">
                              Rest {formatStopwatch(restRemainingSec)}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              Rest Timer
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {restEndMs ? (
                            <button
                              type="button"
                              onClick={cancelRestTimer}
                              className="px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-200 text-[11px] font-semibold active:scale-95"
                            >
                              Stop
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startRestTimer(90)}
                                className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-semibold text-slate-300 hover:text-amber-300 active:scale-95"
                              >
                                1:30
                              </button>
                              <button
                                type="button"
                                onClick={() => startRestTimer(120)}
                                className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[11px] font-semibold text-amber-300 active:scale-95"
                              >
                                2:00
                              </button>
                              <button
                                type="button"
                                onClick={() => startRestTimer(150)}
                                className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-semibold text-slate-300 hover:text-amber-300 active:scale-95"
                              >
                                2:30
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Lift Rows with Saved Weight Memory */}
                      <div className="space-y-1">
                        {WORKOUT_DETAILS[block.workoutKey].lifts.map(
                          (item, idx) => {
                            const liftKey = `${block.workoutKey}-${idx}`;
                            const done = Boolean(day.liftChecks[liftKey]);
                            const savedWeight = prefs.liftWeights[liftKey] || '';
                            return (
                              <div
                                key={idx}
                                className="flex items-start justify-between gap-2 py-1.5 px-2 rounded-xl hover:bg-slate-900/70 transition"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleLiftCheck(block.workoutKey!, idx)
                                  }
                                  className="flex items-start gap-2.5 flex-1 text-left min-w-0"
                                >
                                  <div
                                    className={`w-4 h-4 mt-0.5 rounded-md border flex items-center justify-center shrink-0 transition ${
                                      done
                                        ? 'bg-emerald-500 border-emerald-500 text-slate-950'
                                        : 'border-slate-700 bg-slate-950'
                                    }`}
                                  >
                                    {done && (
                                      <Check className="w-3 h-3 stroke-[3]" />
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <span
                                      className={`text-xs block ${
                                        done
                                          ? 'line-through text-slate-500'
                                          : 'text-slate-200'
                                      }`}
                                    >
                                      {item.text}
                                    </span>
                                    {item.badge && (
                                      <span className="inline-block mt-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300">
                                        {item.badge}
                                      </span>
                                    )}
                                  </div>
                                </button>

                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={savedWeight}
                                  onChange={(e) =>
                                    updateLiftWeight(
                                      block.workoutKey!,
                                      idx,
                                      e.target.value
                                    )
                                  }
                                  placeholder="lb"
                                  aria-label={`Weight for ${item.text}`}
                                  className="w-14 shrink-0 bg-slate-950 border border-slate-800 focus:border-amber-400 rounded-lg px-1.5 py-1 text-[11px] text-right tabular-nums text-slate-200 placeholder:text-slate-600 focus:outline-none"
                                />
                              </div>
                            );
                          }
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* ================================================================ */}
          {/* 6. COMPACT DAILY NOTE (SAVED PER DAY & INCLUDED IN BACKUPS)      */}
          {/* ================================================================ */}
          <section className="rounded-2xl bg-slate-900/60 border border-slate-800/70 px-3.5 py-2.5 flex items-center gap-2">
            <StickyNote className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <input
              type="text"
              value={day.note}
              onChange={(e) =>
                updateDay((prev) => ({ ...prev, note: e.target.value }))
              }
              placeholder="Quick note for this day (shift swap, bicep feel, chapter)…"
              className="flex-1 bg-transparent text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none"
            />
          </section>
        </main>

        {/* Subtle Floating Toast Feedback */}
        {toastMessage && (
          <div className="fixed top-20 inset-x-0 flex justify-center pointer-events-none z-40 px-4">
            <div className="px-3.5 py-2 rounded-full bg-slate-900/95 border border-emerald-500/40 text-emerald-200 text-xs font-semibold shadow-lg shadow-black/50">
              {toastMessage}
            </div>
          </div>
        )}

        {/* Floating Jump-to-Now Pill when scrolled away on Today */}
        {isViewingToday && !activeBlockVisible && !calendarOpen && (
          <div className="fixed safe-bottom-float inset-x-0 flex justify-center pointer-events-none z-30">
            <button
              type="button"
              onClick={jumpToTodayNow}
              className="pointer-events-auto px-3.5 py-2 rounded-full bg-slate-900/95 border border-amber-500/40 text-amber-300 text-xs font-semibold shadow-lg shadow-black/50 flex items-center gap-1.5 hover:bg-slate-800 active:scale-95 transition"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Now · {formatClockTime(now)}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
