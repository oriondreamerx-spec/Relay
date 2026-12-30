"""L3 Python Vision Grounder (cloud vision model coordinate grounding with strict confidence guard)."""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator

from app.capabilities.ai_client import CloudAIClient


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


VISION_LOCATE_PROMPT = """你是一个高精度的桌面 UI 元素视觉定位器。
请在这张单个应用窗口截图中，精确定位以下目标控件的中心点：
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
    def __init__(self, ai_client: CloudAIClient) -> None:
        self._ai = ai_client

    async def vision_locate(
        self,
        image_base64: str,
        target_description: str,
        *,
        min_confidence: float = 0.80,
    ) -> VisionLocateResult:
        prompt = VISION_LOCATE_PROMPT.format(target_description=target_description.strip())
        raw_result = await self._ai.analyze_image(
            image_base64=image_base64,
            prompt=prompt,
            response_model=VisionLocateResult,
        )
        assert isinstance(raw_result, VisionLocateResult)
        return evaluate_vision_result(raw_result, min_confidence=min_confidence)
