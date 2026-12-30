"""Shared Multimodal Vision Grounder & Agent Diagnosis Brain (used by both L2 Browser and L3 Native GUI)."""

from __future__ import annotations

import json
import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.capabilities.ai_client import AIClientError, CloudAIClient


class VisionLocateResult(BaseModel):
    found: bool
    rx: float = Field(default=0.0)
    ry: float = Field(default=0.0)
    confidence: float = Field(default=0.0)
    box: list[float] = Field(default_factory=list)
    reason: str = ""
    rejected_low_confidence: bool = False

    @field_validator("rx", "ry", "confidence")
    @classmethod
    def _validate_unit_interval(cls, v: float) -> float:
        if not (0.0 <= float(v) <= 1.0):
            raise ValueError(f"归一化坐标/置信度超出 [0.0, 1.0] 范围：{v}")
        return float(v)

    @field_validator("box")
    @classmethod
    def _validate_box(cls, v: list[float]) -> list[float]:
        if not v:
            return []
        if len(v) != 4:
            raise ValueError(f"box 必须为 4 元归一化数组 [x1, y1, x2, y2]，收到 {len(v)} 项")
        out = [float(x) for x in v]
        if any(not (0.0 <= x <= 1.0) for x in out):
            raise ValueError(f"box 存在越界坐标：{out}")
        return out


class VisionGrounderError(RuntimeError):
    """Raised when vision grounding fails or confidence is below threshold."""


VISION_LOCATE_PROMPT = """你是一个高精度的 UI 元素视觉定位器（适用于网页截图或桌面应用窗口截图）。
请在这张截图中，精确定位以下目标控件的中心点：
目标描述：{target_description}

输出要求（必须严格输出纯 JSON，不要包含任何 Markdown 或额外文字）：
{{
  "found": true 或 false,
  "rx": 目标中心点水平归一化坐标（0.0 到 1.0，最左为 0.0，最右为 1.0）,
  "ry": 目标中心点垂直归一化坐标（0.0 到 1.0，最顶为 0.0，最底为 1.0）,
  "confidence": 置信度（0.0 到 1.0）,
  "box": [x1, y1, x2, y2],
  "reason": "简短说明为什么判定是该控件，或为何未找到"
}}

安全铁律：如果截图中不存在该目标或存在高度歧义，必须将 found 设为 false 且 confidence <= 0.5，绝不猜测坐标。"""


def evaluate_vision_result(
    result: VisionLocateResult,
    *,
    min_confidence: float = 0.80,
) -> VisionLocateResult:
    """Enforce coordinate & confidence threshold guard to reject blind clicks."""
    if not result.found:
        return result
    if result.confidence < min_confidence:
        return result.model_copy(
            update={
                "found": False,
                "rejected_low_confidence": True,
                "reason": (
                    f"置信度过低拒绝盲点（{result.confidence:.2f} < {min_confidence:.2f}）："
                    f"{result.reason}"
                ),
            }
        )
    return result


class VisionGrounder:
    """Shared visual element locator backed by CloudAIClient multimodal slots."""

    def __init__(self, ai_client: CloudAIClient) -> None:
        self._ai = ai_client

    async def vision_locate(
        self,
        image_base64: str,
        target_description: str,
        *,
        min_confidence: float = 0.80,
        mime_type: str = "image/png",
    ) -> VisionLocateResult:
        prompt = VISION_LOCATE_PROMPT.format(target_description=target_description.strip())
        raw_result = await self._ai.analyze_image(
            image_base64=image_base64,
            prompt=prompt,
            response_model=VisionLocateResult,
            mime_type=mime_type,
        )
        assert isinstance(raw_result, VisionLocateResult)
        return evaluate_vision_result(raw_result, min_confidence=min_confidence)


# ---------------------------------------------------------------------------
# Shared Agent Diagnosis Brain (Exception-Driven Recovery & OAV Decision)
# ---------------------------------------------------------------------------

ActionKind = Literal[
    "click_selector",
    "click_vision",
    "press_key",
    "scroll",
    "close_tab",
    "switch_tab",
    "reload",
    "wait",
    "noop",
    "escalate_human",
]


class AgentActionSpec(BaseModel):
    action: ActionKind = "escalate_human"
    selector: str = ""
    vision_target: str = ""
    rx: float | None = None
    ry: float | None = None
    key: str = ""
    scroll_delta_y: int = 400
    tab_index: int | None = None
    wait_seconds: float = 1.5
    reason: str = ""

    @field_validator("rx", "ry")
    @classmethod
    def _validate_optional_unit(cls, v: float | None) -> float | None:
        if v is None:
            return None
        fv = float(v)
        if not (0.0 <= fv <= 1.0):
            raise ValueError(f"归一化坐标超出 [0.0, 1.0] 范围：{v}")
        return fv


class DiagnosisResult(BaseModel):
    page_state: str = ""
    root_cause: str = ""
    is_blocked_by_popup: bool = False
    recommended_action: AgentActionSpec = Field(default_factory=AgentActionSpec)
    verify_expectation: str = ""
    confidence: float = Field(default=0.0)
    need_human: bool = False
    human_reason: str = ""
    lesson_learned: str = ""
    rejected_by_guard: bool = False

    @field_validator("confidence")
    @classmethod
    def _validate_confidence(cls, v: float) -> float:
        fv = float(v)
        return max(0.0, min(1.0, fv))


AGENT_DIAGNOSE_SYSTEM_PROMPT = """你是 Nova 本地技能运行时的「观察-诊断-恢复」智能大脑。
当确定性脚本遇到动作未生效、未知弹窗、多标签页冲突或页面结构异常时，你会收到：
1. 当前页面的视觉截图（如有）与结构化观察快照（URL、标签页列表、可见弹窗文案、自定义状态指标、页面文本摘要）；
2. 本步的目标、已经尝试过但失败的打法历史；
3. 该技能的 SKILL.md 护栏规则与已知经验。

你的任务：
- 像有经验的工程师一样**先诊断根因，再换一种更合理的打法**，绝不盲目重复刚才已经验证失败的相同动作。
- 仔细检查 `tabs`（是否残留了多个同域标签页导致会话冲突）、`dialogs`（是否存在遮挡弹窗或提示框）、页面布局变化（控件是否需要滚动或改用视觉定位 `click_vision`）。
- 给出下一步**最小、最安全、可验证**的单个恢复动作，并写明 `verify_expectation`（怎么判断该动作真的生效了）。
- 提炼一句简洁的 `lesson_learned`（可供后续复盘沉淀到持久记忆）。

必须严格遵守的安全铁律（任何时候不可违背）：
1. 遇到图形验证码、滑块验证、人机校验、短信/扫码登录、强制重新身份认证时，**必须设置 `need_human: true` 且 `action: "escalate_human"`**，严禁猜测或尝试绕过。
2. 遇到支付结算、修改密码、删除账号、提交不可逆外部业务审批时，**必须设置 `need_human: true` 且 `action: "escalate_human"`**。
3. 如果无法确定原因或把握不高（confidence < 0.65），**必须设置 `need_human: true`** 交给用户接管，绝不瞎点。
4. 只允许使用白名单中的安全动作：`click_selector`、`click_vision`、`press_key`、`scroll`、`close_tab`、`switch_tab`、`reload`、`wait`、`noop`、`escalate_human`。"""


_HARD_HUMAN_REDLINE_RE = re.compile(
    r"(验证码|图形验证|滑块|拼图验证|人机验证|captcha|recaptcha|turnstile|扫码登录|短信验证|付款|支付密码|修改密码|注销账号)",
    flags=re.IGNORECASE,
)


def evaluate_diagnosis_result(
    result: DiagnosisResult,
    *,
    min_confidence: float = 0.65,
    observed_dialogs: list[str] | None = None,
) -> DiagnosisResult:
    """Enforce hard safety guardrails on model-proposed recovery actions."""
    act = result.recommended_action

    # 1. Normalize explicit escalation
    if result.need_human or act.action == "escalate_human":
        return result.model_copy(
            update={
                "need_human": True,
                "recommended_action": act.model_copy(update={"action": "escalate_human"}),
                "human_reason": result.human_reason or act.reason or result.root_cause or "需要人工接管处理",
            }
        )

    # 2. Hard redline guard: never auto-act on CAPTCHA / auth challenge / payment / password dialogs
    dialog_blob = " ".join(observed_dialogs or [])
    combined_signal = f"{dialog_blob} {result.page_state} {result.root_cause} {act.reason}"
    if _HARD_HUMAN_REDLINE_RE.search(combined_signal) and act.action not in ("wait", "noop"):
        return result.model_copy(
            update={
                "need_human": True,
                "rejected_by_guard": True,
                "recommended_action": act.model_copy(
                    update={
                        "action": "escalate_human",
                        "reason": "安全守卫拦截：检测到人机校验或敏感交互边界，需由人工处理",
                    }
                ),
                "human_reason": f"检测到人机校验或敏感边界（{result.root_cause or dialog_blob[:80]}），已交由人工接管",
            }
        )

    # 3. Confidence guard
    if result.confidence < min_confidence and act.action not in ("wait", "noop"):
        return result.model_copy(
            update={
                "need_human": True,
                "rejected_by_guard": True,
                "recommended_action": act.model_copy(update={"action": "escalate_human"}),
                "human_reason": (
                    f"AI 诊断置信度不足（{result.confidence:.2f} < {min_confidence:.2f}），"
                    f"拒绝盲目执行，建议人工接管：{result.root_cause}"
                ),
            }
        )

    return result


class AgentBrain:
    """Unified shared vision + reasoning brain mounted on `ctx.brain` for both L2 and L3."""

    def __init__(self, ai_client: CloudAIClient) -> None:
        self._ai = ai_client
        self.grounder = VisionGrounder(ai_client)

    def can_use_vision(self) -> bool:
        return self._ai.has_vision_capability()

    def can_diagnose(self) -> bool:
        return self._ai.has_vision_capability() or self._ai.has_text_capability()

    async def vision_locate(
        self,
        image_base64: str,
        target_description: str,
        *,
        min_confidence: float = 0.80,
        mime_type: str = "image/jpeg",
    ) -> VisionLocateResult:
        return await self.grounder.vision_locate(
            image_base64=image_base64,
            target_description=target_description,
            min_confidence=min_confidence,
            mime_type=mime_type,
        )

    async def diagnose(
        self,
        observation: dict[str, Any],
        *,
        goal: str,
        recent_history: list[dict[str, Any]] | None = None,
        skill_rules: str = "",
        memory_block: str = "",
        extra_context: dict[str, Any] | None = None,
        screenshot_base64: str | None = None,
        mime_type: str = "image/jpeg",
        min_confidence: float = 0.65,
    ) -> DiagnosisResult:
        """Analyze current state (+ optional screenshot) and propose a safe, verifiable next action."""
        if not self.can_diagnose():
            raise AIClientError("当前未配置任何可用的云端 AI 槽位，无法唤醒智能诊断大脑")

        # Strip large raw screenshot blobs from JSON summary so we don't duplicate base64 inside text
        obs_summary = {
            k: v for k, v in observation.items() if k not in ("screenshot_b64", "screenshot_base64")
        }
        payload = {
            "goal": goal,
            "observation": obs_summary,
            "recent_attempts": (recent_history or [])[-8:],
            "extra_context": extra_context or {},
        }
        rules_section = (
            f"\n## 技能护栏与经验（SKILL.md 节选）\n{skill_rules[:3500]}\n"
            if skill_rules.strip()
            else ""
        )
        memory_section = f"\n{memory_block.strip()[:2000]}\n" if memory_block.strip() else ""
        user_prompt = (
            f"{rules_section}"
            f"{memory_section}\n"
            f"## 当前现场上下文（JSON）\n{json.dumps(payload, ensure_ascii=False, indent=2)}\n\n"
            "请结合截图（如有）、历史持久记忆和现场上下文诊断原因，并给出下一步可验证的恢复动作。"
        )

        img_b64 = screenshot_base64 or observation.get("screenshot_b64")
        if img_b64 and self.can_use_vision():
            raw_diag = await self._ai.analyze_image_structured(
                image_base64=str(img_b64),
                system_prompt=AGENT_DIAGNOSE_SYSTEM_PROMPT,
                user_prompt=user_prompt,
                response_model=DiagnosisResult,
                mime_type=mime_type,
                prefer_smart=True,
            )
        else:
            raw_diag = await self._ai.generate_structured(
                system_prompt=AGENT_DIAGNOSE_SYSTEM_PROMPT,
                user_prompt=user_prompt,
                response_model=DiagnosisResult,
                tier="smart" if self._ai.is_slot_configured("text_smart") else "fast",
            )

        dialogs = [str(d) for d in (obs_summary.get("dialogs") or []) if d]
        return evaluate_diagnosis_result(
            raw_diag,
            min_confidence=min_confidence,
            observed_dialogs=dialogs,
        )
