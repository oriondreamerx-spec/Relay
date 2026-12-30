export interface DawnBridgeInjected {
  readonly baseUrl: string;
  readonly wsUrl: string;
  readonly token: string;
  readonly platform: string;
  readonly nativeAvailable?: boolean;
  readonly nativeTransport?: boolean;
}

export interface DawnNativeFetchReply {
  ok: boolean;
  status: number;
  bodyText: string;
  error?: string;
}

export interface DawnNativeWsEvent {
  id: string;
  type: "open" | "message" | "close" | "error";
  data?: string;
  code?: number;
  reason?: string;
  message?: string;
}

declare global {
  interface Window {
    __DAWN_BRIDGE__?: DawnBridgeInjected;
    __dawnBridgeWsDispatch?: (event: DawnNativeWsEvent) => void;
    webkit?: {
      messageHandlers?: {
        dawnBridgeFetch?: {
          postMessage: (payload: {
            path: string;
            method?: string;
            headers?: Record<string, string>;
            body?: string;
            timeoutMs?: number;
          }) => Promise<DawnNativeFetchReply>;
        };
        dawnBridgeWs?: {
          postMessage: (payload: {
            action: "connect" | "send" | "close";
            id: string;
            data?: string;
          }) => void;
        };
        [key: string]: unknown;
      };
    };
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
  nativeAvailable: boolean;
  installedSkillCount: number;
}

export interface SchemaFieldOption {
  label: string;
  value: string;
}

export interface SchemaField {
  key: string;
  label: string;
  type:
    | "string"
    | "password"
    | "url"
    | "directory"
    | "number"
    | "boolean"
    | "select"
    | "date"
    | "path_list"
    | "textarea";
  required?: boolean;
  default?: unknown;
  placeholder?: string;
  help?: string;
  options?: Array<SchemaFieldOption | string>;
  secret?: boolean;
}

export interface SkillFileSignature {
  extensions: string[];
  header_keywords: string[];
}

export interface SkillTriggers {
  intents: string[];
  file_signatures: SkillFileSignature;
}

export interface SkillSafeguards {
  require_human_review_before_commit: boolean;
  conservation_assertions: string[];
}

export interface LocalSkillSummary {
  id: string;
  version: string;
  name: string;
  short_desc: string;
  category: string;
  dewdrop_color: string;
  allow_cloud_ai: boolean;
  required_layers: string[];
  requires_macos_accessibility: boolean;
  requires_macos_screen_recording: boolean;
  execution_mode: "python" | "pipeline" | "playbook";
  source: "builtin" | "installed";
  enabled: boolean;
  isConfigured: boolean;
  triggers: SkillTriggers;
  local_config_schema: SchemaField[];
  run_params_schema: SchemaField[];
  safeguards: SkillSafeguards;
  has_instructions: boolean;
  installed_at?: string | null;
}

export interface LocalSkillConfigResponse {
  skill_id: string;
  values: Record<string, unknown>;
  secret_keys_set: string[];
  isConfigured: boolean;
  local_config_schema: SchemaField[];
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
  status: "verified" | "skipped_existing" | "failed" | "created";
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

export interface PreviewSourceRef {
  file?: string;
  row_number?: number | null;
  snippet?: string;
}

export interface PreviewBlock {
  label: string;
  value: string;
  source?: PreviewSourceRef | null;
  highlight?: boolean;
}

export interface DiffItem {
  field: string;
  label: string;
  old_value: unknown;
  new_value: unknown;
  kind: "added" | "modified" | "removed" | "unchanged";
}

export interface EditableSoftField {
  key: string;
  label: string;
  value: string;
  help?: string;
}

export interface CaptchaPromptState {
  image_base64: string;
  attempt: number;
  hint: string;
}

export interface DisambiguateOption {
  label: string;
  value: string;
  subtitle?: string | null;
  record?: Record<string, unknown>;
}

export interface PendingDisambiguate {
  run_id?: string;
  skill_id?: string;
  field: string;
  question: string;
  options: DisambiguateOption[];
}

export interface PendingReview {
  assertions: SkillAssertion[];
  preview_blocks: PreviewBlock[];
  diffs: DiffItem[];
  editable_soft_fields: EditableSoftField[];
  can_commit: boolean;
  blocked_reasons: string[];
}

export interface SkillRunSnapshot {
  run_id: string;
  skill_id: string;
  skill_name: string;
  status:
    | "running"
    | "awaiting_review"
    | "success"
    | "partial_success"
    | "aborted"
    | "emergency_stopped"
    | "failed";
  started_at: string;
  completed_at?: string | null;
  output_dir: string;
  summary: string;
  params: Record<string, unknown>;
  steps: SkillStepState[];
  items: SkillFileItem[];
  assertions: SkillAssertion[];
  preview_blocks: PreviewBlock[];
  diffs: DiffItem[];
  pending_captcha?: CaptchaPromptState | null;
  pending_disambiguate?: PendingDisambiguate | null;
  pending_review?: PendingReview | null;
  manual_takeover_active: boolean;
  manual_takeover_message: string;
  paused?: boolean;
  live_watch_enabled?: boolean;
  live_preview_base64?: string | null;
  live_preview_url?: string;
  live_preview_title?: string;
  live_preview_updated_at?: string | null;
  error?: string | null;
}

export interface NativePermissionsStatus {
  available: boolean;
  accessibility: boolean;
  screen_recording: boolean;
  estop_armed: boolean;
  estop_frozen: boolean;
  error?: string;
}

export interface LocalAISlotConfig {
  provider: "deepseek" | "qwen" | "gemini" | "custom";
  model: string;
  base_url: string;
  has_api_key: boolean;
}

export interface LocalAIConfigResponse {
  text_fast: LocalAISlotConfig;
  text_smart: LocalAISlotConfig;
  vision: LocalAISlotConfig;
}

export interface TruthCatalogSummary {
  catalog_dir: string;
  file_count: number;
  files: Array<{
    filename: string;
    type: string;
    size_bytes: number;
    entries: number;
  }>;
}

export interface DiagnosticCheckItem {
  id: string;
  layer: "L1" | "L2" | "L3" | "AI" | "SECURITY";
  name: string;
  passed: boolean;
  skipped: boolean;
  duration_ms: number;
  detail: string;
  suggestion: string;
}

export interface DiagnosticsResponse {
  scope: string;
  all_passed: boolean;
  total_duration_ms: number;
  checks: DiagnosticCheckItem[];
}

export interface ImportAdaptCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface ImportPreviewResponse {
  staging_id: string;
  detected_mode: "python" | "pipeline" | "playbook";
  auto_generated_manifest: boolean;
  manifest: Record<string, unknown>;
  manifest_yaml: string;
  instructions_excerpt: string;
  files_detected: string[];
  adapt_checks: ImportAdaptCheck[];
  warnings: string[];
}

export interface DropMatchItem {
  skill_id: string;
  name: string;
  short_desc: string;
  dewdrop_color: string;
  score: number;
  reasons: string[];
}

export type SkillWsEvent =
  | {
      type: "run_started";
      run_id: string;
      skill_id: string;
      skill_name?: string;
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
      type: "disambiguate_required";
      run_id: string;
      skill_id: string;
      field: string;
      question: string;
      options: DisambiguateOption[];
    }
  | {
      type: "review_ready";
      run_id: string;
      review: PendingReview;
    }
  | {
      type: "manual_takeover_active";
      run_id: string;
      message: string;
    }
  | {
      type: "run_paused";
      run_id: string;
      paused: boolean;
    }
  | {
      type: "live_watch_changed";
      run_id: string;
      enabled: boolean;
    }
  | {
      type: "live_preview";
      run_id: string;
      image_base64: string;
      url: string;
      title: string;
      updated_at: string;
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
      preview_blocks?: PreviewBlock[];
      diffs?: DiffItem[];
      items: SkillFileItem[];
      error?: string | null;
      needs_reflection?: boolean;
      trace_stats?: Record<string, unknown>;
    }
  | {
      type: "emergency_stopped";
      run_ids: string[];
      reason: string;
      timestamp: string;
    }
  | {
      type: "run_snapshot";
      snapshot: SkillRunSnapshot;
    };

export interface SkillMemoryEntry {
  id: string;
  category: "playbook_win" | "known_pitfall" | "site_quirk" | "selector_hint";
  symptom: string;
  root_cause: string;
  action_hint: string;
  confidence: number;
  hit_count: number;
  fail_count: number;
  status: "active" | "stale" | "archived";
  source: "runtime_oav" | "ai_diagnosis" | "reflection" | "manual" | "imported";
  created_at: string;
  last_verified_at: string;
  last_run_id: string;
}

export interface SkillMemoryResponse {
  ok: boolean;
  skill_id: string;
  updated_at: string;
  active_count: number;
  entries: SkillMemoryEntry[];
}

export interface SkillReflectionReport {
  run_id: string;
  skill_id: string;
  created_at: string;
  skipped: boolean;
  skip_reason: string;
  summary: string;
  lessons_recorded: SkillMemoryEntry[];
  proposal_status: "none" | "pending" | "applied" | "dismissed" | "blocked_by_guard";
  proposal_title: string;
  proposal_rationale: string;
  proposal_diff: string;
  guard_warning: string;
  applied_revision_id: string;
}

export interface SkillRevisionItem {
  revision_id: string;
  skill_id: string;
  created_at: string;
  reason: string;
  source_run_id: string;
  size_bytes: number;
  line_count: number;
}
