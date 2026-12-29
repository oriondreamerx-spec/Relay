"""Pydantic models for Dawn Local Engine HTTP and WebSocket protocols."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    ok: bool = True
    version: str
    platform: str
    requiresAuth: bool = True
    authValid: bool = False


class SkillSummary(BaseModel):
    id: str
    version: str
    name: str
    short_desc: str
    category: str = "general"
    dewdrop_color: str = "#FF7A59"
    execution_scope: str = "local_only"
    executor_layer: str = "L2_playwright"
    isConfigured: bool = False
    triggers: list[str] = Field(default_factory=list)
    local_config_schema: list[dict[str, Any]] = Field(default_factory=list)
    run_params_schema: list[dict[str, Any]] = Field(default_factory=list)


class SkillConfigResponse(BaseModel):
    skill_id: str
    config: dict[str, Any] = Field(default_factory=dict)
    hasPassword: bool = False
    siteProfilePath: str = ""
    hasCustomSiteProfile: bool = False
    isConfigured: bool = False


class SkillConfigUpdate(BaseModel):
    jwxt_login_url: str = ""
    username: str = ""
    password: str | None = None
    clear_password: bool = False
    output_dir: str = "~/Downloads/Dawn_成绩单"
    profile_preset: str = "custom"


class RunStartRequest(BaseModel):
    params: dict[str, Any] = Field(default_factory=dict)


class RunStartResponse(BaseModel):
    run_id: str
    skill_id: str
    status: Literal["running"] = "running"


class CaptchaSubmitRequest(BaseModel):
    code: str | None = None
    action: Literal["submit", "refresh", "manual_takeover", "manual_done"] = "submit"


class OpenFolderRequest(BaseModel):
    folder_path: str


class StepState(BaseModel):
    step_id: str
    label: str
    status: Literal["pending", "running", "done", "warning", "error"]
    progress: dict[str, int] | None = None
    detail: str | None = None


class FileVerifiedItem(BaseModel):
    item_index: int
    item_key: str = ""
    title: str
    filename: str
    saved_path: str = ""
    status: Literal["verified", "skipped_existing", "failed"]
    size_bytes: int = 0
    row_count: int | None = None
    error_reason: str | None = None


class AssertionItem(BaseModel):
    id: str
    label: str
    passed: bool
    detail: str = ""
    hard_block: bool = False


class PendingCaptcha(BaseModel):
    image_base64: str
    attempt: int = 1
    hint: str = "请输入图中的图形验证码"


class RunSnapshot(BaseModel):
    run_id: str
    skill_id: str
    status: Literal["running", "success", "partial_success", "aborted", "failed"]
    started_at: str
    completed_at: str | None = None
    output_dir: str = ""
    summary: str = ""
    params: dict[str, Any] = Field(default_factory=dict)
    steps: list[StepState] = Field(default_factory=list)
    items: list[FileVerifiedItem] = Field(default_factory=list)
    assertions: list[AssertionItem] = Field(default_factory=list)
    pending_captcha: PendingCaptcha | None = None
    manual_takeover_active: bool = False
    manual_takeover_message: str = ""
    error: str | None = None
