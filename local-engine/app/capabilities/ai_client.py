"""Unified Cloud Text & Vision Model client (DeepSeek / Qwen / Gemini / Custom OpenAI-compatible)."""

from __future__ import annotations

import base64
import json
import os
import re
import tempfile
import time
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from app.config import get_ai_config_path
from app.models import AIConfigResponse, AIConfigUpdateRequest, AISlotConfig
from app.security import vault

T = TypeVar("T", bound=BaseModel)

AI_VAULT_NS = "ai_slots"

DEFAULT_AI_SLOTS: dict[str, dict[str, str]] = {
    "text_fast": {
        "provider": "deepseek",
        "model": "deepseek-chat",
        "base_url": "https://api.deepseek.com/v1",
    },
    "text_smart": {
        "provider": "deepseek",
        "model": "deepseek-reasoner",
        "base_url": "https://api.deepseek.com/v1",
    },
    "vision": {
        "provider": "qwen",
        "model": "qwen-vl-max",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    },
}

PROVIDER_DEFAULT_BASE_URL: dict[str, str] = {
    "deepseek": "https://api.deepseek.com/v1",
    "qwen": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "gemini": "",
    "custom": "",
}


def strip_think_tags(text: str) -> str:
    """Remove DeepSeek / reasoning <think>...</think> blocks cleanly."""
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE)
    # Also handle unclosed trailing <think> tag if model truncated
    if "<think>" in cleaned.lower():
        cleaned = re.sub(r"<think>[\s\S]*$", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def extract_json_text(raw: str) -> str:
    """Strip <think> tags and ```json fences and extract the primary JSON object/array."""
    text = strip_think_tags(raw)
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text, flags=re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()

    if text.startswith("{") or text.startswith("["):
        return text

    obj_start = text.find("{")
    obj_end = text.rfind("}")
    if obj_start != -1 and obj_end > obj_start:
        return text[obj_start : obj_end + 1]

    arr_start = text.find("[")
    arr_end = text.rfind("]")
    if arr_start != -1 and arr_end > arr_start:
        return text[arr_start : arr_end + 1]

    return text


def _load_raw_ai_config() -> dict[str, dict[str, str]]:
    path = get_ai_config_path()
    result = {k: dict(v) for k, v in DEFAULT_AI_SLOTS.items()}
    if path.exists():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                for slot in ("text_fast", "text_smart", "vision"):
                    if isinstance(loaded.get(slot), dict):
                        item = loaded[slot]
                        provider = str(item.get("provider", result[slot]["provider"]))
                        model = str(item.get("model", result[slot]["model"]))
                        base_url = str(
                            item.get("base_url") or PROVIDER_DEFAULT_BASE_URL.get(provider, "")
                        )
                        result[slot] = {
                            "provider": provider,
                            "model": model,
                            "base_url": base_url,
                        }
        except Exception:
            pass
    return result


def _save_raw_ai_config(data: dict[str, dict[str, str]]) -> None:
    path = get_ai_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".aiconf.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _resolve_slot_key(slot: str, provider: str) -> str | None:
    # 1. Explicit per-slot key in local vault
    key = vault.get_secret(AI_VAULT_NS, slot)
    if key:
        return key
    # 2. Shared provider key in vault (convenient when text_fast & text_smart share DeepSeek key)
    key = vault.get_secret(AI_VAULT_NS, f"provider:{provider}")
    if key:
        return key
    # 3. Environment variable fallback for local dev/CI
    env_map = {
        "deepseek": ("DEEPSEEK_API_KEY",),
        "qwen": ("DASHSCOPE_API_KEY", "QWEN_API_KEY"),
        "gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
        "custom": ("DAWN_CUSTOM_AI_API_KEY", "OPENAI_API_KEY"),
    }
    for env_name in env_map.get(provider, ()):
        val = os.environ.get(env_name, "").strip()
        if val:
            return val
    return None


def get_ai_config_response() -> AIConfigResponse:
    raw = _load_raw_ai_config()
    slots: dict[str, AISlotConfig] = {}
    for slot_name in ("text_fast", "text_smart", "vision"):
        cfg = raw[slot_name]
        provider = cfg["provider"]
        slots[slot_name] = AISlotConfig(
            provider=provider,  # type: ignore[arg-type]
            model=cfg["model"],
            base_url=cfg.get("base_url", ""),
            has_api_key=bool(_resolve_slot_key(slot_name, provider)),
        )
    return AIConfigResponse(
        text_fast=slots["text_fast"],
        text_smart=slots["text_smart"],
        vision=slots["vision"],
    )


def update_ai_config(update: AIConfigUpdateRequest) -> AIConfigResponse:
    raw = _load_raw_ai_config()
    for slot_name in ("text_fast", "text_smart", "vision"):
        patch = getattr(update, slot_name)
        if patch is None:
            continue
        base_url = patch.base_url.strip() or PROVIDER_DEFAULT_BASE_URL.get(patch.provider, "")
        raw[slot_name] = {
            "provider": patch.provider,
            "model": patch.model.strip(),
            "base_url": base_url,
        }
        if patch.clear_api_key:
            vault.delete_secret(AI_VAULT_NS, slot_name)
        elif patch.api_key is not None and patch.api_key.strip():
            clean_key = patch.api_key.strip()
            vault.set_secret(AI_VAULT_NS, slot_name, clean_key)
            # Also store as provider default if not set yet so sibling slots work seamlessly
            if not vault.has_secret(AI_VAULT_NS, f"provider:{patch.provider}"):
                vault.set_secret(AI_VAULT_NS, f"provider:{patch.provider}", clean_key)
    _save_raw_ai_config(raw)
    return get_ai_config_response()


class AIClientError(RuntimeError):
    """Raised when an AI slot is unconfigured or fails."""


class CloudAIClient:
    """Unified cloud text + vision client exposed to skills as `ctx.llm`."""

    def __init__(self, allow_cloud_ai: bool = True) -> None:
        self.allow_cloud_ai = allow_cloud_ai

    def _ensure_allowed(self) -> None:
        if not self.allow_cloud_ai:
            raise AIClientError("当前技能已显式声明 allow_cloud_ai=false，禁止调用云端模型")

    def _slot_runtime(self, slot: str) -> tuple[str, str, str, str]:
        raw = _load_raw_ai_config()
        cfg = raw[slot]
        provider = cfg["provider"]
        model = cfg["model"]
        base_url = cfg.get("base_url") or PROVIDER_DEFAULT_BASE_URL.get(provider, "")
        api_key = _resolve_slot_key(slot, provider)
        if not api_key:
            raise AIClientError(
                f"本机 AI 槽位「{slot}」（{provider}/{model}）尚未配置 API Key，请在底座体检台填入"
            )
        return provider, model, base_url, api_key

    def is_slot_configured(self, slot: str = "text_fast") -> bool:
        try:
            self._slot_runtime(slot)
            return True
        except AIClientError:
            return False

    @staticmethod
    def _is_multimodal_capable(provider: str, model: str) -> bool:
        p = provider.lower().strip()
        m = model.lower().strip()
        if p == "gemini":
            return True
        return any(
            token in m
            for token in ("vl", "vision", "gpt-4o", "gpt-4.1", "gpt-5", "claude-3", "claude-4", "gemini", "omni")
        )

    def _resolve_vision_runtime(self, *, prefer_smart: bool = False) -> tuple[str, str, str, str]:
        """Resolve best configured multimodal slot (supports native Gemini sharing across slots)."""
        candidates = ("text_smart", "vision", "text_fast") if prefer_smart else ("vision", "text_smart", "text_fast")
        last_err: Exception | None = None
        for slot in candidates:
            try:
                provider, model, base_url, api_key = self._slot_runtime(slot)
                if slot == "vision" or self._is_multimodal_capable(provider, model):
                    return provider, model, base_url, api_key
            except AIClientError as exc:
                last_err = exc
                continue
        raise AIClientError(
            str(last_err)
            if last_err
            else "尚未配置可用的视觉/多模态 AI 槽位（请在底座体检台配置 Gemini 或 vision 槽位）"
        )

    def has_vision_capability(self) -> bool:
        if not self.allow_cloud_ai:
            return False
        try:
            self._resolve_vision_runtime(prefer_smart=False)
            return True
        except AIClientError:
            return False

    def has_text_capability(self) -> bool:
        if not self.allow_cloud_ai:
            return False
        return self.is_slot_configured("text_smart") or self.is_slot_configured("text_fast")

    async def generate_text(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        tier: str = "fast",
        temperature: float = 0.2,
    ) -> str:
        self._ensure_allowed()
        slot = "text_smart" if tier == "smart" else "text_fast"
        provider, model, base_url, api_key = self._slot_runtime(slot)

        if provider == "gemini":
            return await self._call_gemini_text(
                api_key=api_key,
                model=model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                temperature=temperature,
            )

        return await self._call_openai_compat_text(
            api_key=api_key,
            base_url=base_url,
            model=model,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            temperature=temperature,
        )

    async def generate_structured(
        self,
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        *,
        tier: str = "fast",
    ) -> T:
        self._ensure_allowed()
        schema_json = json.dumps(response_model.model_json_schema(), ensure_ascii=False)
        strict_system = (
            f"{system_prompt}\n\n"
            "请严格只输出符合以下 JSON Schema 的纯 JSON 对象，不要包含额外解释或 Markdown 文本：\n"
            f"{schema_json}"
        )

        last_err: Exception | None = None
        prompt_to_send = user_prompt
        for attempt in range(2):
            raw = await self.generate_text(
                strict_system,
                prompt_to_send,
                tier=tier,
                temperature=0.1,
            )
            try:
                return parse_structured_output(raw, response_model)
            except (ValueError, ValidationError, json.JSONDecodeError) as exc:
                last_err = exc
                if attempt == 0:
                    prompt_to_send = (
                        f"{user_prompt}\n\n"
                        f"【上次输出格式校验失败，请修正并仅输出合法 JSON】错误信息：{exc}"
                    )
        raise AIClientError(f"结构化输出解析失败（重试 1 次后仍无效）：{last_err}")

    async def analyze_image(
        self,
        image_base64: str,
        prompt: str,
        *,
        response_model: type[T] | None = None,
        mime_type: str = "image/png",
        system_prompt: str | None = None,
        prefer_smart: bool = False,
    ) -> str | T:
        self._ensure_allowed()
        provider, model, base_url, api_key = self._resolve_vision_runtime(prefer_smart=prefer_smart)

        full_prompt = prompt
        if response_model is not None:
            schema_json = json.dumps(response_model.model_json_schema(), ensure_ascii=False)
            full_prompt = (
                f"{prompt}\n\n请仅输出严格符合该 JSON Schema 的纯 JSON 对象：\n{schema_json}"
            )

        if provider == "gemini":
            raw = await self._call_gemini_vision(
                api_key=api_key,
                model=model,
                image_base64=image_base64,
                mime_type=mime_type,
                prompt=full_prompt,
                system_prompt=system_prompt,
            )
        else:
            raw = await self._call_openai_compat_vision(
                api_key=api_key,
                base_url=base_url,
                model=model,
                image_base64=image_base64,
                mime_type=mime_type,
                prompt=full_prompt,
                system_prompt=system_prompt,
            )

        if response_model is not None:
            return parse_structured_output(raw, response_model)
        return strip_think_tags(raw)

    async def analyze_image_structured(
        self,
        image_base64: str,
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        *,
        mime_type: str = "image/jpeg",
        prefer_smart: bool = True,
    ) -> T:
        """Multimodal structured output with 1 automatic schema-repair retry."""
        self._ensure_allowed()
        last_err: Exception | None = None
        prompt_to_send = user_prompt
        for attempt in range(2):
            try:
                res = await self.analyze_image(
                    image_base64=image_base64,
                    prompt=prompt_to_send,
                    response_model=response_model,
                    mime_type=mime_type,
                    system_prompt=system_prompt,
                    prefer_smart=prefer_smart,
                )
                assert isinstance(res, response_model)
                return res
            except (ValueError, ValidationError, json.JSONDecodeError) as exc:
                last_err = exc
                if attempt == 0:
                    prompt_to_send = (
                        f"{user_prompt}\n\n"
                        f"【上次输出格式校验失败，请修正并仅输出合法 JSON】错误信息：{exc}"
                    )
        raise AIClientError(f"多模态结构化输出解析失败（重试 1 次后仍无效）：{last_err}")

    async def chat_json_turn(
        self,
        messages: list[dict[str, str]],
        *,
        tier: str = "smart",
    ) -> str:
        """Multi-turn helper used by GenericAgentExecutor for zero-code SKILL.md execution."""
        self._ensure_allowed()
        slot = "text_smart" if tier == "smart" else "text_fast"
        if not self.is_slot_configured(slot) and slot == "text_smart":
            slot = "text_fast"
        provider, model, base_url, api_key = self._slot_runtime(slot)

        if provider == "gemini":
            system_parts = [m["content"] for m in messages if m["role"] == "system"]
            convo = "\n\n".join(
                f"[{m['role'].upper()}]\n{m['content']}"
                for m in messages
                if m["role"] != "system"
            )
            return await self._call_gemini_text(
                api_key=api_key,
                model=model,
                system_prompt="\n".join(system_parts),
                user_prompt=convo,
                temperature=0.15,
            )

        from openai import AsyncOpenAI

        client = AsyncOpenAI(api_key=api_key, base_url=base_url or None, timeout=60.0)
        try:
            resp = await client.chat.completions.create(
                model=model,
                messages=messages,  # type: ignore[arg-type]
                temperature=0.15,
            )
            content = resp.choices[0].message.content or ""
            return strip_think_tags(content)
        finally:
            await client.close()

    async def chat_multimodal_turn(
        self,
        messages: list[dict[str, str]],
        *,
        image_base64: str | None = None,
        mime_type: str = "image/jpeg",
        tier: str = "smart",
    ) -> str:
        """Multi-turn helper attaching ONLY the latest visual frame when vision capability is configured."""
        self._ensure_allowed()
        if not image_base64 or not self.has_vision_capability():
            return await self.chat_json_turn(messages, tier=tier)

        provider, model, base_url, api_key = self._resolve_vision_runtime(
            prefer_smart=(tier == "smart")
        )
        system_parts = [m["content"] for m in messages if m["role"] == "system"]
        system_prompt = "\n".join(system_parts)
        convo = "\n\n".join(
            f"[{m['role'].upper()}]\n{m['content']}"
            for m in messages
            if m["role"] != "system"
        )
        prompt = (
            f"{convo}\n\n"
            "[LATEST_SCREENSHOT]\n"
            "上方附带的是当前浏览器最新一帧实时截图。请结合截图画面与对话历史，输出下一步纯 JSON 工具调用。"
        )
        if provider == "gemini":
            return await self._call_gemini_vision(
                api_key=api_key,
                model=model,
                image_base64=image_base64,
                mime_type=mime_type,
                prompt=prompt,
                system_prompt=system_prompt or None,
            )
        return await self._call_openai_compat_vision(
            api_key=api_key,
            base_url=base_url,
            model=model,
            image_base64=image_base64,
            mime_type=mime_type,
            prompt=prompt,
            system_prompt=system_prompt or None,
        )

    async def test_slot(self, slot: str) -> dict[str, Any]:
        started = time.perf_counter()
        try:
            provider, model, _, _ = self._slot_runtime(slot)
            if slot == "vision":
                # 1x1 white PNG test pixel
                tiny_png_b64 = (
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8"
                    "/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
                )
                reply = await self.analyze_image(
                    tiny_png_b64,
                    "请回复 ok 两个字母确认你已收到图片。",
                )
                return {
                    "slot": slot,
                    "ok": True,
                    "provider": provider,
                    "model": model,
                    "duration_ms": int((time.perf_counter() - started) * 1000),
                    "preview": str(reply)[:80],
                }
            else:
                tier = "smart" if slot == "text_smart" else "fast"
                reply = await self.generate_text(
                    "你是连通性测试助手。",
                    "请仅回复：OK",
                    tier=tier,
                    temperature=0.0,
                )
                return {
                    "slot": slot,
                    "ok": True,
                    "provider": provider,
                    "model": model,
                    "duration_ms": int((time.perf_counter() - started) * 1000),
                    "preview": str(reply)[:80],
                }
        except Exception as exc:
            return {
                "slot": slot,
                "ok": False,
                "duration_ms": int((time.perf_counter() - started) * 1000),
                "error": str(exc),
            }

    @staticmethod
    async def _call_openai_compat_text(
        *,
        api_key: str,
        base_url: str,
        model: str,
        system_prompt: str,
        user_prompt: str,
        temperature: float,
    ) -> str:
        from openai import AsyncOpenAI

        client = AsyncOpenAI(api_key=api_key, base_url=base_url or None, timeout=60.0)
        try:
            kwargs: dict[str, Any] = {
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            }
            if "reasoner" not in model.lower():
                kwargs["temperature"] = temperature
            resp = await client.chat.completions.create(**kwargs)
            content = resp.choices[0].message.content or ""
            return strip_think_tags(content)
        finally:
            await client.close()

    @staticmethod
    async def _call_openai_compat_vision(
        *,
        api_key: str,
        base_url: str,
        model: str,
        image_base64: str,
        mime_type: str,
        prompt: str,
        system_prompt: str | None = None,
    ) -> str:
        from openai import AsyncOpenAI

        clean_b64 = image_base64.split(",", 1)[-1].strip()
        data_uri = f"data:{mime_type};base64,{clean_b64}"
        client = AsyncOpenAI(api_key=api_key, base_url=base_url or None, timeout=60.0)
        try:
            messages: list[dict[str, Any]] = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append(
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": data_uri}},
                    ],
                }
            )
            resp = await client.chat.completions.create(
                model=model,
                messages=messages,  # type: ignore[arg-type]
                temperature=0.1,
            )
            content = resp.choices[0].message.content or ""
            return strip_think_tags(content)
        finally:
            await client.close()

    @staticmethod
    async def _call_gemini_text(
        *,
        api_key: str,
        model: str,
        system_prompt: str,
        user_prompt: str,
        temperature: float,
    ) -> str:
        import asyncio
        from google import genai
        from google.genai import types

        def _sync_call() -> str:
            client = genai.Client(api_key=api_key)
            resp = client.models.generate_content(
                model=model,
                contents=user_prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    temperature=temperature,
                ),
            )
            return resp.text or ""

        raw = await asyncio.to_thread(_sync_call)
        return strip_think_tags(raw)

    @staticmethod
    async def _call_gemini_vision(
        *,
        api_key: str,
        model: str,
        image_base64: str,
        mime_type: str,
        prompt: str,
        system_prompt: str | None = None,
    ) -> str:
        import asyncio
        from google import genai
        from google.genai import types

        clean_b64 = image_base64.split(",", 1)[-1].strip()
        raw_bytes = base64.b64decode(clean_b64)

        def _sync_call() -> str:
            client = genai.Client(api_key=api_key)
            cfg_kwargs: dict[str, Any] = {"temperature": 0.1}
            if system_prompt:
                cfg_kwargs["system_instruction"] = system_prompt
            resp = client.models.generate_content(
                model=model,
                contents=[
                    types.Part.from_bytes(data=raw_bytes, mime_type=mime_type),
                    prompt,
                ],
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
            return resp.text or ""

        raw = await asyncio.to_thread(_sync_call)
        return strip_think_tags(raw)


def parse_structured_output(raw_text: str, response_model: type[T]) -> T:
    """Clean <think> & markdown fences, parse JSON, and validate against Pydantic model."""
    json_str = extract_json_text(raw_text)
    parsed = json.loads(json_str)
    return response_model.model_validate(parsed)
