"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LightMood } from "@/lib/morandi";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import {
  ACCESSORY_PRICES,
  DEFAULT_EQUIPPED_ACCESSORIES,
  DEFAULT_PET_NAMES,
  PET_UNLOCK_PRICES,
  isValidAccessoryId,
  isValidPetId,
  type PetAccessoryId,
  type PetId,
} from "@/lib/pet-config";
import type {
  PetCelebratePayload,
  PetStateRecord,
} from "./types";

const DAILY_STATS_KEY = "dawn_pet_daily_snacks_v2";

const INITIAL_PET_STATE: PetStateRecord = {
  active_pet_id: "shiba_mochi",
  pet_names: { ...DEFAULT_PET_NAMES },
  snacks_balance: 0,
  total_snacks_earned: 0,
  unlocked_pets: ["shiba_mochi"],
  unlocked_accessories: ["none", "sprout", "sunglasses", "scarf"],
  equipped_accessories: { ...DEFAULT_EQUIPPED_ACCESSORIES },
  companion_days: 1,
  last_active_date: "",
  snooze_mode: false,
  cached_greeting: null,
};

interface CelebrateSignal {
  seq: number;
  payload: PetCelebratePayload;
}

interface GreetingSignal {
  seq: number;
  text: string;
}

interface PetActionResult {
  ok: boolean;
  error?: string;
}

interface PetContextValue {
  petState: PetStateRecord;
  stateLoaded: boolean;
  activePetName: string;
  activeAccessory: PetAccessoryId;
  todaySnacksEarned: number;
  todayDone: number;
  todayTotal: number;
  lightMood: LightMood;
  serverDate: string;
  islandListening: boolean;
  celebrateSignal: CelebrateSignal | null;
  greetingSignal: GreetingSignal | null;
  setIslandListening: (listening: boolean) => void;
  awardSnacks: (amount: number, reason?: string) => Promise<PetActionResult>;
  unlockPet: (petId: PetId) => Promise<PetActionResult>;
  switchPet: (petId: PetId) => Promise<PetActionResult>;
  renamePet: (petId: PetId, name: string) => Promise<PetActionResult>;
  unlockAccessory: (accessoryId: PetAccessoryId) => Promise<PetActionResult>;
  equipAccessory: (accessoryId: PetAccessoryId) => Promise<PetActionResult>;
  toggleSnooze: (snooze: boolean) => Promise<PetActionResult>;
  requestGreeting: (force?: boolean) => Promise<void>;
  refreshPetState: () => Promise<void>;
}

const PetContext = createContext<PetContextValue | null>(null);

interface PetProviderProps {
  userId?: string;
  lightMood: LightMood;
  serverDate: string;
  todayDone: number;
  todayTotal: number;
  externalCelebrate?: CelebrateSignal | null;
  children: ReactNode;
}

function sanitizeRemoteState(raw: Record<string, unknown>): PetStateRecord {
  const activePetId: PetId = isValidPetId(raw.active_pet_id)
    ? raw.active_pet_id
    : "shiba_mochi";

  const rawNames = (raw.pet_names ?? {}) as Record<string, string>;
  const petNames: Record<PetId, string> = {
    shiba_mochi: rawNames.shiba_mochi || DEFAULT_PET_NAMES.shiba_mochi,
    orange_cat_mochi:
      rawNames.orange_cat_mochi || DEFAULT_PET_NAMES.orange_cat_mochi,
    capybara_mochi:
      rawNames.capybara_mochi || DEFAULT_PET_NAMES.capybara_mochi,
  };

  const rawUnlockedPets = Array.isArray(raw.unlocked_pets)
    ? (raw.unlocked_pets.filter(isValidPetId) as PetId[])
    : [];
  const unlockedPets: PetId[] =
    rawUnlockedPets.length > 0 ? rawUnlockedPets : ["shiba_mochi"];

  const rawUnlockedAcc = Array.isArray(raw.unlocked_accessories)
    ? (raw.unlocked_accessories.filter(isValidAccessoryId) as PetAccessoryId[])
    : [];
  const unlockedAcc: PetAccessoryId[] =
    rawUnlockedAcc.length > 0
      ? rawUnlockedAcc
      : ["none", "sprout", "sunglasses", "scarf"];

  const rawEquipped = (raw.equipped_accessories ?? {}) as Record<string, string>;
  const equipped: Record<PetId, PetAccessoryId> = {
    shiba_mochi: isValidAccessoryId(rawEquipped.shiba_mochi)
      ? rawEquipped.shiba_mochi
      : "none",
    orange_cat_mochi: isValidAccessoryId(rawEquipped.orange_cat_mochi)
      ? rawEquipped.orange_cat_mochi
      : "none",
    capybara_mochi: isValidAccessoryId(rawEquipped.capybara_mochi)
      ? rawEquipped.capybara_mochi
      : "none",
  };

  return {
    active_pet_id: activePetId,
    pet_names: petNames,
    snacks_balance: Math.max(0, Number(raw.snacks_balance ?? 0)),
    total_snacks_earned: Math.max(0, Number(raw.total_snacks_earned ?? 0)),
    unlocked_pets: unlockedPets,
    unlocked_accessories: unlockedAcc,
    equipped_accessories: equipped,
    companion_days: Math.max(1, Number(raw.companion_days ?? 1)),
    last_active_date:
      typeof raw.last_active_date === "string" ? raw.last_active_date : "",
    snooze_mode: Boolean(raw.snooze_mode),
    cached_greeting:
      (raw.cached_greeting as PetStateRecord["cached_greeting"]) ?? null,
  };
}

export function PetProvider({
  userId,
  lightMood,
  serverDate,
  todayDone,
  todayTotal,
  externalCelebrate = null,
  children,
}: PetProviderProps) {
  const [petState, setPetState] = useState<PetStateRecord>(INITIAL_PET_STATE);
  const [stateLoaded, setStateLoaded] = useState(false);
  const [todaySnacksEarned, setTodaySnacksEarned] = useState(0);
  const [islandListening, setIslandListening] = useState(false);
  const [celebrateSignal, setCelebrateSignal] =
    useState<CelebrateSignal | null>(null);
  const [greetingSignal, setGreetingSignal] = useState<GreetingSignal | null>(
    null
  );

  const celebrateSeqRef = useRef(0);
  const greetingSeqRef = useRef(0);
  const lastExternalSeqRef = useRef(0);
  const lastGreetingKeyRef = useRef<string>("");

  // Hydrate today's snack counter from localStorage (lightweight daily display helper)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DAILY_STATS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { date?: string; earned?: number };
        if (parsed.date === serverDate && typeof parsed.earned === "number") {
          setTodaySnacksEarned(Math.max(0, parsed.earned));
          return;
        }
      }
      setTodaySnacksEarned(0);
    } catch {
      // ignore
    }
  }, [serverDate]);

  const recordTodaySnacks = useCallback(
    (delta: number) => {
      setTodaySnacksEarned((prev) => {
        const next = prev + delta;
        try {
          window.localStorage.setItem(
            DAILY_STATS_KEY,
            JSON.stringify({ date: serverDate, earned: next })
          );
        } catch {
          // ignore
        }
        return next;
      });
    },
    [serverDate]
  );

  const refreshPetState = useCallback(async () => {
    try {
      const res = await fetch("/api/pet/state", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { state?: Record<string, unknown> };
      if (json.state) {
        setPetState(sanitizeRemoteState(json.state));
      }
    } catch {
      // Keep default state gracefully if offline or migration pending
    } finally {
      setStateLoaded(true);
    }
  }, []);

  // Initial load from Supabase via /api/pet/state
  useEffect(() => {
    void refreshPetState();
  }, [refreshPetState]);

  // Supabase Realtime subscription on pet_state (strictly tenant-filtered by user_id)
  useEffect(() => {
    if (!userId) return;
    const sb = getSupabaseBrowser();
    if (!sb) return;

    const channel = sb
      .channel(`dawn-pet-state-sync-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "pet_state",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const nextRow = payload.new as Record<string, unknown> | undefined;
          if (nextRow && nextRow.singleton_key === "default") {
            setPetState(sanitizeRemoteState(nextRow));
          } else {
            void refreshPetState();
          }
        }
      )
      .subscribe();

    return () => {
      sb.removeChannel(channel);
    };
  }, [userId, refreshPetState]);

  const sendPatch = useCallback(
    async (
      action: string,
      payload: Record<string, unknown>
    ): Promise<PetActionResult> => {
      try {
        const res = await fetch("/api/pet/state", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, payload }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          state?: Record<string, unknown>;
          error?: string;
        };
        if (!res.ok) {
          return { ok: false, error: json.error || "操作失败" };
        }
        if (json.state) {
          setPetState(sanitizeRemoteState(json.state));
        }
        return { ok: true };
      } catch {
        return { ok: false, error: "网络连接异常" };
      }
    },
    []
  );

  const awardSnacks = useCallback(
    async (amount: number, reason?: string): Promise<PetActionResult> => {
      const cleanAmount = Math.max(1, Math.floor(amount));
      recordTodaySnacks(cleanAmount);
      // Optimistic local increment so UI updates immediately
      setPetState((prev) => ({
        ...prev,
        snacks_balance: prev.snacks_balance + cleanAmount,
        total_snacks_earned: prev.total_snacks_earned + cleanAmount,
      }));
      return sendPatch("award_snacks", { amount: cleanAmount, reason });
    },
    [recordTodaySnacks, sendPatch]
  );

  const unlockPet = useCallback(
    async (petId: PetId): Promise<PetActionResult> => {
      const price = PET_UNLOCK_PRICES[petId];
      if (petState.snacks_balance < price) {
        return {
          ok: false,
          error: `还差 ${price - petState.snacks_balance} 颗晨星零食`,
        };
      }
      return sendPatch("unlock_pet", { pet_id: petId, auto_switch: true });
    },
    [petState.snacks_balance, sendPatch]
  );

  const switchPet = useCallback(
    async (petId: PetId): Promise<PetActionResult> => {
      setPetState((prev) => ({ ...prev, active_pet_id: petId }));
      return sendPatch("switch_pet", { pet_id: petId });
    },
    [sendPatch]
  );

  const renamePet = useCallback(
    async (petId: PetId, name: string): Promise<PetActionResult> => {
      const trimmed = name.trim();
      if (!trimmed) return { ok: false, error: "昵称不能为空" };
      setPetState((prev) => ({
        ...prev,
        pet_names: { ...prev.pet_names, [petId]: trimmed },
      }));
      return sendPatch("rename_pet", { pet_id: petId, name: trimmed });
    },
    [sendPatch]
  );

  const unlockAccessory = useCallback(
    async (accessoryId: PetAccessoryId): Promise<PetActionResult> => {
      const price = ACCESSORY_PRICES[accessoryId];
      if (petState.snacks_balance < price) {
        return {
          ok: false,
          error: `还差 ${price - petState.snacks_balance} 颗晨星零食`,
        };
      }
      return sendPatch("unlock_accessory", {
        accessory_id: accessoryId,
        pet_id: petState.active_pet_id,
      });
    },
    [petState.snacks_balance, petState.active_pet_id, sendPatch]
  );

  const equipAccessory = useCallback(
    async (accessoryId: PetAccessoryId): Promise<PetActionResult> => {
      setPetState((prev) => ({
        ...prev,
        equipped_accessories: {
          ...prev.equipped_accessories,
          [prev.active_pet_id]: accessoryId,
        },
      }));
      return sendPatch("equip_accessory", {
        pet_id: petState.active_pet_id,
        accessory_id: accessoryId,
      });
    },
    [petState.active_pet_id, sendPatch]
  );

  const toggleSnooze = useCallback(
    async (snooze: boolean): Promise<PetActionResult> => {
      setPetState((prev) => ({ ...prev, snooze_mode: snooze }));
      return sendPatch("toggle_snooze", { snooze_mode: snooze });
    },
    [sendPatch]
  );

  // Request Helium cached greeting when entering homepage or switching lightMood / active pet
  const requestGreeting = useCallback(
    async (force = false) => {
      if (petState.snooze_mode) return;
      try {
        const res = await fetch("/api/pet/greeting", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slot: lightMood, force }),
        });
        if (!res.ok) return;
        const json = (await res.json()) as { text?: string };
        if (json.text && json.text.trim()) {
          greetingSeqRef.current += 1;
          setGreetingSignal({
            seq: greetingSeqRef.current,
            text: json.text.trim(),
          });
        }
      } catch {
        // Silent fallback: never interrupt user with network error
      }
    },
    [lightMood, petState.snooze_mode]
  );

  // Automatically trigger greeting once after state loads or when slot / active pet changes
  useEffect(() => {
    if (!stateLoaded || petState.snooze_mode) return;
    const key = `${serverDate}:${lightMood}:${petState.active_pet_id}`;
    if (lastGreetingKeyRef.current === key) return;
    lastGreetingKeyRef.current = key;

    const timer = setTimeout(() => {
      void requestGreeting(false);
    }, 900);
    return () => clearTimeout(timer);
  }, [
    stateLoaded,
    serverDate,
    lightMood,
    petState.active_pet_id,
    petState.snooze_mode,
    requestGreeting,
  ]);

  // React to task / matter completion signal from RelayWorkbench
  useEffect(() => {
    if (
      externalCelebrate &&
      externalCelebrate.seq > lastExternalSeqRef.current
    ) {
      lastExternalSeqRef.current = externalCelebrate.seq;
      const amount = externalCelebrate.payload.snackAmount ?? 1;
      void awardSnacks(amount, externalCelebrate.payload.reason);
      celebrateSeqRef.current += 1;
      setCelebrateSignal({
        seq: celebrateSeqRef.current,
        payload: {
          ...externalCelebrate.payload,
          snackAmount: amount,
        },
      });
    }
  }, [externalCelebrate, awardSnacks]);

  const activePetName =
    petState.pet_names[petState.active_pet_id] ||
    DEFAULT_PET_NAMES[petState.active_pet_id];

  const activeAccessory =
    petState.equipped_accessories[petState.active_pet_id] || "none";

  const value = useMemo<PetContextValue>(
    () => ({
      petState,
      stateLoaded,
      activePetName,
      activeAccessory,
      todaySnacksEarned,
      todayDone,
      todayTotal,
      lightMood,
      serverDate,
      islandListening,
      celebrateSignal,
      greetingSignal,
      setIslandListening,
      awardSnacks,
      unlockPet,
      switchPet,
      renamePet,
      unlockAccessory,
      equipAccessory,
      toggleSnooze,
      requestGreeting,
      refreshPetState,
    }),
    [
      petState,
      stateLoaded,
      activePetName,
      activeAccessory,
      todaySnacksEarned,
      todayDone,
      todayTotal,
      lightMood,
      serverDate,
      islandListening,
      celebrateSignal,
      greetingSignal,
      awardSnacks,
      unlockPet,
      switchPet,
      renamePet,
      unlockAccessory,
      equipAccessory,
      toggleSnooze,
      requestGreeting,
      refreshPetState,
    ]
  );

  return <PetContext.Provider value={value}>{children}</PetContext.Provider>;
}

export function usePet(): PetContextValue {
  const ctx = useContext(PetContext);
  if (!ctx) {
    throw new Error("usePet must be used inside PetProvider");
  }
  return ctx;
}

export function usePetOptional(): PetContextValue | null {
  return useContext(PetContext);
}
