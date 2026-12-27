import type { Task } from "@/types/relay";
import type { LightMood } from "@/lib/morandi";

export type PetState =
  | "idle"
  | "walking"
  | "snoozing"
  | "celebrating"
  | "listening"
  | "picked_up"
  | "petted"
  | "easter_egg";

export type PetAccessoryId = "none" | "sprout" | "sunglasses" | "scarf";

export type PetFacing = "left" | "right";

export type PetSpriteKey = "idle" | "snoozing" | "celebrating" | "listening";

export type PetSpriteSet = Record<PetSpriteKey, string>;

export interface AccessoryAnchor {
  sprout: { left: number; top: number };
  sunglasses: { left: number; top: number };
  scarf: { left: number; top: number };
}

export interface PetRenderProps {
  pet: PetDefinition;
  state: PetState;
  accessory: PetAccessoryId;
  facing: PetFacing;
  lightMood: LightMood;
  size?: number;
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
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  accentColor: string;
  /** Default horizontal facing of the base idle sprite */
  defaultFacing: PetFacing;
  /** Ratio (0-1) from top of square canvas to the visible bottom edge of paws */
  visibleBottomRatio: number;
  sprites: PetSpriteSet;
  accessoryAnchors: Partial<Record<PetSpriteKey, AccessoryAnchor>>;
  supportedAccessories: PetAccessoryId[];
  lines: PetDialogueLines;
}

export interface PetAccessoryMeta {
  id: PetAccessoryId;
  label: string;
}

export interface PetPreferences {
  activePetId: string;
  accessory: PetAccessoryId;
  dndSnooze: boolean;
}

export interface PetDailyStats {
  date: string;
  treatsFed: number;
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
  variant?: "default" | "celebrate" | "reminder";
}

export interface PetCelebratePayload {
  taskTitle?: string;
  side?: "left" | "right" | "center";
}
