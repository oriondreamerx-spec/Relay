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
import { DEFAULT_PET_ID } from "./PetRegistry";
import type {
  PetAccessoryId,
  PetCelebratePayload,
  PetDailyStats,
  PetPreferences,
} from "./types";

const PREFS_STORAGE_KEY = "dawn_pet_prefs_v1";
const DAILY_STORAGE_KEY = "dawn_pet_daily_v1";

const DEFAULT_PREFS: PetPreferences = {
  activePetId: DEFAULT_PET_ID,
  accessory: "none",
  dndSnooze: false,
};

interface CelebrateSignal {
  seq: number;
  payload: PetCelebratePayload;
}

interface PetContextValue {
  preferences: PetPreferences;
  treatsFedToday: number;
  todayDone: number;
  todayTotal: number;
  lightMood: LightMood;
  serverDate: string;
  islandListening: boolean;
  celebrateSignal: CelebrateSignal | null;
  setAccessory: (accessory: PetAccessoryId) => void;
  setDndSnooze: (snooze: boolean) => void;
  setActivePetId: (petId: string) => void;
  setIslandListening: (listening: boolean) => void;
  triggerCelebrate: (payload?: PetCelebratePayload) => void;
}

const PetContext = createContext<PetContextValue | null>(null);

interface PetProviderProps {
  lightMood: LightMood;
  serverDate: string;
  todayDone: number;
  todayTotal: number;
  externalCelebrate?: CelebrateSignal | null;
  children: ReactNode;
}

export function PetProvider({
  lightMood,
  serverDate,
  todayDone,
  todayTotal,
  externalCelebrate = null,
  children,
}: PetProviderProps) {
  const [preferences, setPreferences] = useState<PetPreferences>(DEFAULT_PREFS);
  const [treatsFedToday, setTreatsFedToday] = useState<number>(0);
  const [islandListening, setIslandListening] = useState<boolean>(false);
  const [celebrateSignal, setCelebrateSignal] =
    useState<CelebrateSignal | null>(null);
  const celebrateSeqRef = useRef(0);
  const lastExternalSeqRef = useRef(0);
  const hydratedRef = useRef(false);

  // Hydrate preferences & daily treat counter from localStorage
  useEffect(() => {
    try {
      const rawPrefs = window.localStorage.getItem(PREFS_STORAGE_KEY);
      if (rawPrefs) {
        const parsed = JSON.parse(rawPrefs) as Partial<PetPreferences>;
        setPreferences({
          activePetId:
            typeof parsed.activePetId === "string"
              ? parsed.activePetId
              : DEFAULT_PET_ID,
          accessory:
            parsed.accessory === "sprout" ||
            parsed.accessory === "sunglasses" ||
            parsed.accessory === "scarf"
              ? parsed.accessory
              : "none",
          dndSnooze: Boolean(parsed.dndSnooze),
        });
      }

      const rawDaily = window.localStorage.getItem(DAILY_STORAGE_KEY);
      if (rawDaily) {
        const parsed = JSON.parse(rawDaily) as Partial<PetDailyStats>;
        if (parsed.date === serverDate && typeof parsed.treatsFed === "number") {
          setTreatsFedToday(Math.max(0, parsed.treatsFed));
        } else {
          setTreatsFedToday(0);
        }
      }
    } catch {
      // Ignore storage read errors in restricted environments
    } finally {
      hydratedRef.current = true;
    }
  }, [serverDate]);

  // Persist preferences
  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify(preferences)
      );
    } catch {
      // Ignore storage write errors
    }
  }, [preferences]);

  // Persist daily treat count
  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      const payload: PetDailyStats = {
        date: serverDate,
        treatsFed: treatsFedToday,
      };
      window.localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage write errors
    }
  }, [serverDate, treatsFedToday]);

  const setAccessory = useCallback((accessory: PetAccessoryId) => {
    setPreferences((prev) => ({ ...prev, accessory }));
  }, []);

  const setDndSnooze = useCallback((dndSnooze: boolean) => {
    setPreferences((prev) => ({ ...prev, dndSnooze }));
  }, []);

  const setActivePetId = useCallback((activePetId: string) => {
    setPreferences((prev) => ({ ...prev, activePetId }));
  }, []);

  const triggerCelebrate = useCallback((payload: PetCelebratePayload = {}) => {
    celebrateSeqRef.current += 1;
    setTreatsFedToday((c) => c + 1);
    setCelebrateSignal({
      seq: celebrateSeqRef.current,
      payload,
    });
  }, []);

  useEffect(() => {
    if (
      externalCelebrate &&
      externalCelebrate.seq > lastExternalSeqRef.current
    ) {
      lastExternalSeqRef.current = externalCelebrate.seq;
      triggerCelebrate(externalCelebrate.payload);
    }
  }, [externalCelebrate, triggerCelebrate]);

  const value = useMemo<PetContextValue>(
    () => ({
      preferences,
      treatsFedToday,
      todayDone,
      todayTotal,
      lightMood,
      serverDate,
      islandListening,
      celebrateSignal,
      setAccessory,
      setDndSnooze,
      setActivePetId,
      setIslandListening,
      triggerCelebrate,
    }),
    [
      preferences,
      treatsFedToday,
      todayDone,
      todayTotal,
      lightMood,
      serverDate,
      islandListening,
      celebrateSignal,
      setAccessory,
      setDndSnooze,
      setActivePetId,
      triggerCelebrate,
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
