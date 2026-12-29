export interface DawnBridgeInjected {
  readonly baseUrl: string;
  readonly wsUrl: string;
  readonly token: string;
  readonly platform: string;
}

declare global {
  interface Window {
    __DAWN_BRIDGE__?: DawnBridgeInjected;
  }
}

export interface AuthorizedSkill {
  skill_id: string;
  display_order: number;
  config_meta: Record<string, unknown>;
}

export interface LocalHealthResponse {
  ok: boolean;
  version: string;
  platform: string;
  requiresAuth: boolean;
  authValid: boolean;
}

export interface LocalSkillSummary {
  id: string;
  version: string;
  name: string;
  short_desc: string;
  category: string;
  dewdrop_color: string;
  execution_scope: string;
  executor_layer: string;
  isConfigured: boolean;
  triggers: string[];
}

export interface LocalSkillConfigData {
  jwxt_login_url: string;
  username: string;
  output_dir: string;
  profile_preset: string;
}

export interface LocalSkillConfigResponse {
  skill_id: string;
  config: LocalSkillConfigData;
  hasPassword: boolean;
  siteProfilePath: string;
  hasCustomSiteProfile: boolean;
  isConfigured: boolean;
}

export interface SkillStepState {
  step_id: string;
  label: string;
  status: "pending" | "running" | "done" | "warning" | "error";
  progress?: { current: number; total: number } | null;
  detail?: string | null;
}

export interface SkillFileItem {
  item_index: number;
  item_key: string;
  title: string;
  filename: string;
  saved_path: string;
  status: "verified" | "skipped_existing" | "failed";
  size_bytes: number;
  row_count?: number | null;
  error_reason?: string | null;
}

export interface SkillAssertion {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
  hard_block: boolean;
}

export interface CaptchaPromptState {
  image_base64: string;
  attempt: number;
  hint: string;
}

export interface SkillRunSnapshot {
  run_id: string;
  skill_id: string;
  status: "running" | "success" | "partial_success" | "aborted" | "failed";
  started_at: string;
  completed_at?: string | null;
  output_dir: string;
  summary: string;
  params: Record<string, unknown>;
  steps: SkillStepState[];
  items: SkillFileItem[];
  assertions: SkillAssertion[];
  pending_captcha?: CaptchaPromptState | null;
  manual_takeover_active: boolean;
  manual_takeover_message: string;
  error?: string | null;
}

export type SkillWsEvent =
  | {
      type: "run_started";
      run_id: string;
      skill_id: string;
      timestamp: string;
    }
  | {
      type: "step_update";
      run_id: string;
      step_id: string;
      label: string;
      status: SkillStepState["status"];
      progress?: { current: number; total: number } | null;
      detail?: string | null;
    }
  | {
      type: "captcha_required";
      run_id: string;
      image_base64: string;
      attempt: number;
      hint: string;
    }
  | {
      type: "manual_takeover_active";
      run_id: string;
      message: string;
    }
  | ({
      type: "file_verified";
      run_id: string;
    } & SkillFileItem)
  | {
      type: "run_completed";
      run_id: string;
      status: SkillRunSnapshot["status"];
      output_dir: string;
      summary: string;
      assertions: SkillAssertion[];
      items: SkillFileItem[];
      error?: string | null;
    }
  | {
      type: "run_snapshot";
      snapshot: SkillRunSnapshot;
    };
