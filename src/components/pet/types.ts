import type { Task } from "@/types/relay";
import type { LightMood } from "@/lib/morandi";
import type { PetAccessoryId, PetId } from "@/lib/pet-config";

export type { PetAccessoryId, PetId };

export type PetState =
  | "idle"
  | "walking"
  | "snoozing"
  | "celebrating"
  | "listening"
  | "picked_up"
  | "petted"
  | "easter_egg";

export type PetFacing = "left" | "right";

export type PetSpriteKey = "idle" | "snoozing" | "celebrating" | "listening";

export type PetSpriteSet = Record<PetSpriteKey, string>;

export interface AccessoryPoint {
  left: number;
  top: number;
  rotate?: number;
  scale?: number;
}

export interface AccessoryAnchor {
  sprout: AccessoryPoint;
  sunglasses: AccessoryPoint;
  scarf: AccessoryPoint;
  coffee: AccessoryPoint;
  nightcap: AccessoryPoint;
  bowtie: AccessoryPoint;
}

export interface PetPhysicsProfile {
  /** Idle breathing cycle duration in seconds */
  breatheDuration: number;
  /** Celebrating jump peak in px (negative) */
  jumpHeight: number;
  /** Walking speed multiplier (1.0 = normal, <1 = slower) */
  walkSpeedFactor: number;
  /** Base interval between autonomous roaming actions (ms) */
  roamIntervalMs: number;
  /** Probability (0..1) of entering a casual nap during idle ticks */
  autoSnoozeChance: number;
  /** Clicks within 3s required to trigger personality easter egg */
  easterEggClicks: number;
}

export interface PetDialogueLines {
  morning: string[];
  afternoon: string[];
  evening: string[];
  lateNight: string[];
  celebrate: string[];
  petted: string[];
  easterEgg: string[];
  pickedUp: string[];
  listening: string[];
  snoozing: string[];
}

export interface PetDefinition {
  id: PetId;
  defaultName: string;
  speciesLabel: string;
  personalityTag: string;
  tagline: string;
  unlockPrice: number;
  accentColor: string;
  /** Default horizontal facing of the base idle sprite */
  defaultFacing: PetFacing;
  /** Ratio (0-1) from top of square canvas to the visible bottom edge of paws */
  visibleBottomRatio: number;
  sprites: PetSpriteSet;
  physics: PetPhysicsProfile;
  accessoryAnchors: Partial<Record<PetSpriteKey, AccessoryAnchor>>;
  supportedAccessories: PetAccessoryId[];
  lines: PetDialogueLines;
}

export interface PetRenderProps {
  pet: PetDefinition;
  state: PetState;
  accessory: PetAccessoryId;
  facing: PetFacing;
  lightMood: LightMood;
  size?: number;
  celebrationTier?: "normal" | "luxury" | "matter";
}

export interface PetAccessoryMeta {
  id: PetAccessoryId;
  label: string;
  price: number;
}

export interface CachedGreetingData {
  date: string;
  slot: "morning" | "afternoon" | "evening";
  pet_id: string;
  text: string;
}

export interface PetStateRecord {
  active_pet_id: PetId;
  pet_names: Record<PetId, string>;
  snacks_balance: number;
  total_snacks_earned: number;
  unlocked_pets: PetId[];
  unlocked_accessories: PetAccessoryId[];
  equipped_accessories: Record<PetId, PetAccessoryId>;
  companion_days: number;
  last_active_date: string;
  snooze_mode: boolean;
  cached_greeting: CachedGreetingData | null;
}

export interface PetMemoryRecord {
  id: string;
  period_key: string;
  period_label: string;
  pet_id: string;
  pet_name: string;
  mood_tag: string;
  title: string;
  content: string;
  created_at: string;
}

export interface WaitingReminderTarget {
  task: Task;
  personName: string;
  days: number;
}

export interface PetBubbleState {
  id: string;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs: number;
  variant?: "default" | "celebrate" | "luxury" | "reminder";
}

export interface PetCelebratePayload {
  taskTitle?: string;
  side?: "left" | "right" | "center";
  snackAmount?: number;
  tier?: "normal" | "luxury" | "matter";
  reason?: string;
}
