"""Strong Pydantic models for Dawn Local Skill Runtime Foundation (L1 + L2 + L3 + Cloud AI)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class HealthResponse(BaseModel):
    ok: bool = True
    version: str
    platform: str
    requiresAuth: bool = True
    authValid: bool = False
    nativeAvailable: bool = False
    installedSkillCount: int = 0


class SchemaFieldOption(BaseModel):
    label: str
    value: str


class SchemaField(BaseModel):
    key: str
    label: str
    type: Literal[
        "string",
        "password",
        "url",
        "directory",
        "number",
        "boolean",
        "select",
        "date",
        "path_list",
        "textarea",
    ] = "string"
    required: bool = False
    default: Any = None
    placeholder: str = ""
    help: str = ""
    options: list[SchemaFieldOption | str] = Field(default_factory=list)
    secret: bool = False


class SkillFileSignature(BaseModel):
    extensions: list[str] = Field(default_factory=list)
    header_keywords: list[str] = Field(default_factory=list)


class SkillTriggers(BaseModel):
    intents: list[str] = Field(default_factory=list)
    file_signatures: SkillFileSignature = Field(default_factory=SkillFileSignature)


class SkillSafeguards(BaseModel):
    require_human_review_before_commit: bool = False
    conservation_assertions: list[str] = Field(default_factory=list)


class SkillSummary(BaseModel):
    id: str
    version: str = "1.0.0"
    name: str
    short_desc: str = ""
    category: str = "general"
    dewdrop_color: str = "#D46A43"
    allow_cloud_ai: bool = True
    required_layers: list[str] = Field(default_factory=lambda: ["L1"])
    requires_macos_accessibility: bool = False
    requires_macos_screen_recording: bool = False
    execution_mode: Literal["python", "pipeline", "playbook"] = "playbook"
    source: Literal["builtin", "installed"] = "installed"
    enabled: bool = True
    isConfigured: bool = True
    triggers: SkillTriggers = Field(default_factory=SkillTriggers)
    local_config_schema: list[SchemaField] = Field(default_factory=list)
    run_params_schema: list[SchemaField] = Field(default_factory=list)
    safeguards: SkillSafeguards = Field(default_factory=SkillSafeguards)
    has_instructions: bool = False
    installed_at: str | None = None


class SkillConfigUpdate(BaseModel):
    values: dict[str, Any] = Field(default_factory=dict)
    secrets: dict[str, str | None] = Field(default_factory=dict)
    clear_secrets: list[str] = Field(default_factory=list)


class SkillConfigResponse(BaseModel):
    skill_id: str
    values: dict[str, Any] = Field(default_factory=dict)
    secret_keys_set: list[str] = Field(default_factory=list)
    isConfigured: bool = True
    local_config_schema: list[SchemaField] = Field(default_factory=list)


class RunStartRequest(BaseModel):
    params: dict[str, Any] = Field(default_factory=dict)


class RunStartResponse(BaseModel):
    run_id: str
    skill_id: str
    status: Literal["running"] = "running"


class CaptchaSubmitRequest(BaseModel):
    action: Literal["submit", "refresh", "manual_takeover", "manual_done"] = "submit"
    code: str | None = None


class WatchToggleRequest(BaseModel):
    enabled: bool = True


class DisambiguateOption(BaseModel):
    label: str
    value: str
    subtitle: str | None = None
    record: dict[str, Any] = Field(default_factory=dict)


class DisambiguateSubmitRequest(BaseModel):
    selected_value: str
    selected_label: str | None = None


class CommitReviewRequest(BaseModel):
    approved: bool = True
    edited_soft_fields: dict[str, str] = Field(default_factory=dict)


class StepState(BaseModel):
    step_id: str
    label: str
    status: Literal["pending", "running", "done", "warning", "error"]
    progress: dict[str, int] | None = None
    detail: str | None = None


class AssertionItem(BaseModel):
    id: str
    label: str
    passed: bool
    detail: str = ""
    hard_block: bool = True


class PreviewSourceRef(BaseModel):
    file: str = ""
    row_number: int | None = None
    snippet: str = ""


class PreviewBlock(BaseModel):
    label: str
    value: str
    source: PreviewSourceRef | None = None
    highlight: bool = False


class DiffItem(BaseModel):
    field: str
    label: str
    old_value: Any = None
    new_value: Any = None
    kind: Literal["added", "modified", "removed", "unchanged"] = "modified"


class EditableSoftField(BaseModel):
    key: str
    label: str
    value: str
    help: str = ""


class OutputFileItem(BaseModel):
    item_index: int = 0
    item_key: str = ""
    title: str
    filename: str
    saved_path: str
    status: Literal["verified", "skipped_existing", "failed", "created"] = "verified"
    size_bytes: int = 0
    row_count: int | None = None
    error_reason: str | None = None


class PendingCaptcha(BaseModel):
    image_base64: str
    attempt: int = 1
    hint: str = "请输入图中的图形验证码"


class PendingDisambiguate(BaseModel):
    field: str
    question: str
    options: list[DisambiguateOption] = Field(default_factory=list)


class PendingReview(BaseModel):
    assertions: list[AssertionItem] = Field(default_factory=list)
    preview_blocks: list[PreviewBlock] = Field(default_factory=list)
    diffs: list[DiffItem] = Field(default_factory=list)
    editable_soft_fields: list[EditableSoftField] = Field(default_factory=list)
    can_commit: bool = True
    blocked_reasons: list[str] = Field(default_factory=list)


class SkillResult(BaseModel):
    status: Literal["success", "partial_success", "aborted", "failed", "emergency_stopped"] = "success"
    summary: str = ""
    output_dir: str = ""
    output_files: list[OutputFileItem] = Field(default_factory=list)
    assertions: list[AssertionItem] = Field(default_factory=list)
    preview_blocks: list[PreviewBlock] = Field(default_factory=list)
    diffs: list[DiffItem] = Field(default_factory=list)
    error: str | None = None

    @field_validator("status", mode="before")
    @classmethod
    def _normalize_status(cls, value: Any) -> Any:
        if isinstance(value, str) and value.strip().lower() == "error":
            return "failed"
        return value


class RunSnapshot(BaseModel):
    run_id: str
    skill_id: str
    skill_name: str = ""
    status: Literal[
        "running",
        "awaiting_review",
        "success",
        "partial_success",
        "aborted",
        "emergency_stopped",
        "failed",
    ] = "running"
    started_at: str
    completed_at: str | None = None
    output_dir: str = ""
    summary: str = ""
    params: dict[str, Any] = Field(default_factory=dict)
    steps: list[StepState] = Field(default_factory=list)
    items: list[OutputFileItem] = Field(default_factory=list)
    assertions: list[AssertionItem] = Field(default_factory=list)
    preview_blocks: list[PreviewBlock] = Field(default_factory=list)
    diffs: list[DiffItem] = Field(default_factory=list)
    pending_captcha: PendingCaptcha | None = None
    pending_disambiguate: PendingDisambiguate | None = None
    pending_review: PendingReview | None = None
    manual_takeover_active: bool = False
    manual_takeover_message: str = ""
    paused: bool = False
    live_watch_enabled: bool = True
    live_preview_base64: str | None = None
    live_preview_url: str = ""
    live_preview_title: str = ""
    live_preview_updated_at: str | None = None
    error: str | None = None


class OpenFolderRequest(BaseModel):
    folder_path: str


class DropMatchRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)


class StageLocalFileItem(BaseModel):
    filename: str
    content_base64: str


class StageLocalRequest(BaseModel):
    files: list[StageLocalFileItem] = Field(default_factory=list)


class AISlotConfig(BaseModel):
    provider: Literal["deepseek", "qwen", "gemini", "custom"] = "deepseek"
    model: str = "deepseek-chat"
    base_url: str = ""
    has_api_key: bool = False


class AIConfigResponse(BaseModel):
    text_fast: AISlotConfig
    text_smart: AISlotConfig
    vision: AISlotConfig


class AISlotUpdate(BaseModel):
    provider: Literal["deepseek", "qwen", "gemini", "custom"]
    model: str
    base_url: str = ""
    api_key: str | None = None
    clear_api_key: bool = False


class AIConfigUpdateRequest(BaseModel):
    text_fast: AISlotUpdate | None = None
    text_smart: AISlotUpdate | None = None
    vision: AISlotUpdate | None = None


class AITestRequest(BaseModel):
    slot: Literal["text_fast", "text_smart", "vision", "all"] = "all"


class OpenPrivacyRequest(BaseModel):
    target: Literal["accessibility", "screen_recording"]


class DiagnosticsRequest(BaseModel):
    scope: Literal["all", "l1", "l2", "l3_readonly", "l3_interactive", "ai"] = "l1"


class DiagnosticCheckItem(BaseModel):
    id: str
    layer: Literal["L1", "L2", "L3", "AI", "SECURITY"]
    name: str
    passed: bool
    skipped: bool = False
    duration_ms: int = 0
    detail: str = ""
    suggestion: str = ""


class DiagnosticsResponse(BaseModel):
    scope: str
    all_passed: bool
    total_duration_ms: int
    checks: list[DiagnosticCheckItem] = Field(default_factory=list)


class ImportSkillRequest(BaseModel):
    filename: str
    content_base64: str | None = None
    raw_text: str | None = None


class ImportAdaptCheck(BaseModel):
    id: str
    label: str
    ok: bool
    detail: str = ""


class ImportPreviewResponse(BaseModel):
    staging_id: str
    detected_mode: Literal["python", "pipeline", "playbook"]
    auto_generated_manifest: bool = False
    manifest: dict[str, Any]
    manifest_yaml: str
    instructions_excerpt: str = ""
    files_detected: list[str] = Field(default_factory=list)
    adapt_checks: list[ImportAdaptCheck] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class ImportCommitRequest(BaseModel):
    staging_id: str
    manifest_yaml: str | None = None
    overwrite: bool = True


class ToggleSkillRequest(BaseModel):
    enabled: bool
