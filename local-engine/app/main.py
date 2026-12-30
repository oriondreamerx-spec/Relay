"""FastAPI application for Dawn Local Skill Runtime Foundation (127.0.0.1:8765)."""

from __future__ import annotations

import base64
import hmac
import subprocess
import sys
import zipfile
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response

from app.capabilities.ai_client import (
    CloudAIClient,
    get_ai_config_response,
    update_ai_config,
)
from app.capabilities.l1_truth_catalog import truth_catalog
from app.capabilities.l3_gui import L3GuiCapability
from app.config import (
    ENGINE_VERSION,
    expand_user_path,
    get_bridge_token,
    get_native_bridge_url,
    get_skill_state_dir,
    get_staging_dir,
    is_origin_allowed,
    sanitize_id,
)
from app.diagnostics import run_diagnostics
from app.importer import commit_skill_import, preview_skill_import
from app.memory_store import list_skill_traces, memory_store, read_skill_trace
from app.reflector import (
    apply_reflection_proposal,
    dismiss_reflection_proposal,
    list_reflection_reports,
    list_skill_revisions,
    reflect_on_run,
    rollback_skill_revision,
)
from app.models import (
    AIConfigUpdateRequest,
    AITestRequest,
    CaptchaSubmitRequest,
    CommitReviewRequest,
    DiagnosticsRequest,
    DisambiguateSubmitRequest,
    DropMatchRequest,
    HealthResponse,
    ImportCommitRequest,
    ImportSkillRequest,
    OpenFolderRequest,
    OpenPrivacyRequest,
    RunStartRequest,
    RunStartResponse,
    SkillConfigUpdate,
    StageLocalRequest,
    ToggleSkillRequest,
    WatchToggleRequest,
)
from app.registry import (
    get_loaded_skill,
    get_skill_config_response,
    list_skill_summaries,
    load_skill_executor,
    match_dropped_files,
    read_skill_config_values,
    save_skill_config,
    set_skill_enabled,
    uninstall_skill,
)
from app.runner import run_manager

app = FastAPI(
    title="Dawn Local Skill Runtime Foundation",
    version=ENGINE_VERSION,
    docs_url=None,
    redoc_url=None,
)


def _extract_bearer(auth_header: str | None) -> str:
    if not auth_header:
        return ""
    parts = auth_header.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return ""


def _token_matches(candidate: str) -> bool:
    expected = get_bridge_token()
    if not candidate or not expected:
        return False
    return hmac.compare_digest(candidate, expected)


def _apply_cors_pna_headers(response: Response, origin: str | None) -> Response:
    if origin and is_origin_allowed(origin):
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "false"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
        response.headers["Access-Control-Allow-Private-Network"] = "true"
        response.headers["Vary"] = "Origin"
    return response


@app.middleware("http")
async def security_and_cors_middleware(request: Request, call_next: Any) -> Response:
    origin = request.headers.get("origin")

    if origin and not is_origin_allowed(origin):
        return JSONResponse(
            status_code=403,
            content={"error": "ORIGIN_NOT_ALLOWED", "message": "来源域名不在本地引擎白名单中"},
        )

    if request.method == "OPTIONS":
        preflight = Response(status_code=204)
        return _apply_cors_pna_headers(preflight, origin)

    path = request.url.path
    if path.startswith("/api/") and path != "/api/health":
        token = _extract_bearer(request.headers.get("authorization"))
        if not _token_matches(token):
            resp = JSONResponse(
                status_code=401,
                content={"error": "UNAUTHORIZED", "message": "本地桥接令牌无效或缺失"},
            )
            return _apply_cors_pna_headers(resp, origin)

    response = await call_next(request)
    return _apply_cors_pna_headers(response, origin)


# --- Health & Skill Registry ---

@app.get("/api/health", response_model=HealthResponse)
async def health(request: Request) -> HealthResponse:
    token = _extract_bearer(request.headers.get("authorization"))
    skills = list_skill_summaries()
    return HealthResponse(
        ok=True,
        version=ENGINE_VERSION,
        platform=sys.platform,
        requiresAuth=True,
        authValid=_token_matches(token),
        nativeAvailable=bool(get_native_bridge_url()),
        installedSkillCount=len(skills),
    )


@app.get("/api/skills")
async def list_skills() -> dict[str, Any]:
    skills = list_skill_summaries()
    return {"skills": [s.model_dump() for s in skills]}


@app.get("/api/skills/{skill_id}/config")
async def get_skill_config(skill_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    return get_skill_config_response(loaded).model_dump()


@app.put("/api/skills/{skill_id}/config")
async def put_skill_config(skill_id: str, body: SkillConfigUpdate) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    return save_skill_config(loaded, body).model_dump()


@app.post("/api/skills/{skill_id}/toggle")
async def toggle_skill(skill_id: str, body: ToggleSkillRequest) -> dict[str, Any]:
    ok = set_skill_enabled(skill_id, body.enabled)
    if not ok:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    return {"ok": True, "skill_id": skill_id, "enabled": body.enabled}


@app.delete("/api/skills/{skill_id}")
async def delete_skill(skill_id: str) -> dict[str, Any]:
    ok, msg = uninstall_skill(skill_id)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg}


@app.post("/api/skills/{skill_id}/export")
async def export_skill_zip(skill_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None or not loaded.skill_dir.exists():
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")

    downloads_dir = Path.home() / "Downloads"
    downloads_dir.mkdir(parents=True, exist_ok=True)
    safe_name = sanitize_id(loaded.skill_id, "skill")
    filename = f"{safe_name}.zip"
    dest_path = downloads_dir / filename
    tmp_path = downloads_dir / f".{filename}.tmp"

    ignored_dirs = {"__pycache__", ".git", ".venv", ".pytest_cache", "node_modules"}
    ignored_files = {".DS_Store"}
    ignored_suffixes = {".pyc", ".pyo"}

    included_memory = False
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            written_arcnames: set[str] = set()
            for item in sorted(loaded.skill_dir.rglob("*")):
                if not item.is_file():
                    continue
                rel = item.relative_to(loaded.skill_dir)
                if any(part in ignored_dirs for part in rel.parts):
                    continue
                if item.name in ignored_files or item.suffix.lower() in ignored_suffixes:
                    continue
                arcname = f"{safe_name}/{rel.as_posix()}"
                zf.write(item, arcname=arcname)
                written_arcnames.add(arcname)

            # Include sanitized skill memory.json if present (never config.json or secrets)
            mem_arc = f"{safe_name}/memory.json"
            mem_file = get_skill_state_dir(loaded.skill_id) / "memory.json"
            if mem_file.exists() and mem_file.is_file() and mem_arc not in written_arcnames:
                zf.write(mem_file, arcname=mem_arc)
                included_memory = True
        tmp_path.replace(dest_path)
    except Exception as exc:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        raise HTTPException(status_code=500, detail=f"打包技能失败：{exc}") from exc

    try:
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(dest_path)])
        else:
            _open_path_in_os(downloads_dir)
    except Exception:
        pass

    return {
        "ok": True,
        "skill_id": loaded.skill_id,
        "filename": filename,
        "saved_path": str(dest_path),
        "size_bytes": dest_path.stat().st_size,
        "included_memory": included_memory,
    }


@app.get("/api/skills/{skill_id}/memory")
async def get_skill_memory(skill_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    mem = memory_store.load(loaded.skill_id)
    return {
        "ok": True,
        "skill_id": loaded.skill_id,
        "updated_at": mem.updated_at,
        "active_count": sum(1 for e in mem.entries if e.status == "active"),
        "entries": [e.model_dump() for e in mem.entries],
    }


@app.delete("/api/skills/{skill_id}/memory/{entry_id}")
async def delete_skill_memory_entry(skill_id: str, entry_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    deleted = memory_store.delete_entry(loaded.skill_id, entry_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"未找到记忆条目：{entry_id}")
    return {"ok": True, "skill_id": loaded.skill_id, "deleted_id": entry_id}


@app.delete("/api/skills/{skill_id}/memory")
async def clear_skill_memory(skill_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    memory_store.clear(loaded.skill_id)
    return {"ok": True, "skill_id": loaded.skill_id}


@app.get("/api/skills/{skill_id}/traces")
async def get_skill_traces(skill_id: str, limit: int = 15) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    safe_limit = max(1, min(limit, 30))
    return {
        "ok": True,
        "skill_id": loaded.skill_id,
        "traces": list_skill_traces(loaded.skill_id, limit=safe_limit),
    }


@app.get("/api/skills/{skill_id}/traces/{run_id}")
async def get_skill_trace_detail(skill_id: str, run_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    events = read_skill_trace(loaded.skill_id, run_id)
    if not events:
        raise HTTPException(status_code=404, detail=f"未找到运行轨迹：{run_id}")
    return {
        "ok": True,
        "skill_id": loaded.skill_id,
        "run_id": run_id,
        "events": events,
    }


@app.post("/api/skills/{skill_id}/reflect")
async def trigger_skill_reflection(skill_id: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None or not loaded.skill_dir.exists():
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    payload = body or {}
    run_id = payload.get("run_id")
    force = bool(payload.get("force", False))
    try:
        report = await reflect_on_run(
            loaded.skill_id,
            loaded.skill_dir,
            run_id=str(run_id) if run_id else None,
            force=force,
        )
        return {
            "ok": True,
            "report": report.model_dump(exclude={"proposed_full_markdown"}),
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/skills/{skill_id}/reflections")
async def get_skill_reflections(skill_id: str, limit: int = 15) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    return {
        "ok": True,
        "skill_id": loaded.skill_id,
        "reflections": list_reflection_reports(loaded.skill_id, limit=max(1, min(limit, 30))),
    }


@app.post("/api/skills/{skill_id}/reflections/{run_id}/apply")
async def post_apply_reflection(skill_id: str, run_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None or not loaded.skill_dir.exists():
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    try:
        return apply_reflection_proposal(loaded.skill_id, loaded.skill_dir, run_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/skills/{skill_id}/reflections/{run_id}/dismiss")
async def post_dismiss_reflection(skill_id: str, run_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    try:
        return dismiss_reflection_proposal(loaded.skill_id, run_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/skills/{skill_id}/revisions")
async def get_skill_revisions(skill_id: str, limit: int = 20) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    return {
        "ok": True,
        "skill_id": loaded.skill_id,
        "revisions": list_skill_revisions(loaded.skill_id, limit=max(1, min(limit, 30))),
    }


@app.post("/api/skills/{skill_id}/revisions/{revision_id}/rollback")
async def post_rollback_revision(skill_id: str, revision_id: str) -> dict[str, Any]:
    loaded = get_loaded_skill(skill_id)
    if loaded is None or not loaded.skill_dir.exists():
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    try:
        return rollback_skill_revision(loaded.skill_id, loaded.skill_dir, revision_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# --- Zero-Code Skill Package Upload & Auto-Adaptation ---

@app.post("/api/skills/import/preview")
async def import_skill_preview(body: ImportSkillRequest) -> dict[str, Any]:
    try:
        res = await preview_skill_import(
            filename=body.filename,
            content_base64=body.content_base64,
            raw_text=body.raw_text,
        )
        return res.model_dump()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/skills/import/commit")
async def import_skill_commit(body: ImportCommitRequest) -> dict[str, Any]:
    try:
        summary = commit_skill_import(
            staging_id=body.staging_id,
            manifest_yaml=body.manifest_yaml,
            overwrite=body.overwrite,
        )
        return {"ok": True, "skill": summary.model_dump()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# --- Skill Execution & Human-in-the-Loop ---

@app.post("/api/skills/{skill_id}/run", response_model=RunStartResponse)
async def start_skill_run(skill_id: str, body: RunStartRequest) -> RunStartResponse:
    loaded = get_loaded_skill(skill_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")

    try:
        executor = load_skill_executor(loaded)
        config_values, _ = read_skill_config_values(loaded)
        ctx = await run_manager.start_run(
            skill_id=loaded.skill_id,
            skill_name=str(loaded.manifest.get("name", loaded.skill_id)),
            skill_dir=loaded.skill_dir,
            manifest=loaded.manifest,
            config=config_values,
            params=body.params,
            executor=executor,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RunStartResponse(run_id=ctx.run_id, skill_id=skill_id, status="running")


@app.get("/api/runs/{run_id}")
async def get_run_status(run_id: str) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    return ctx.snapshot.model_dump()


@app.post("/api/runs/{run_id}/captcha")
async def submit_run_captcha(run_id: str, body: CaptchaSubmitRequest) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    accepted = ctx.submit_captcha_response(body.model_dump())
    if not accepted:
        raise HTTPException(status_code=409, detail="当前任务未处于等待验证码或手动登录状态")
    return {"ok": True, "run_id": run_id, "action": body.action}


@app.post("/api/runs/{run_id}/disambiguate")
async def submit_run_disambiguate(run_id: str, body: DisambiguateSubmitRequest) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    accepted = ctx.submit_disambiguate_response(body.model_dump())
    if not accepted:
        raise HTTPException(status_code=409, detail="当前任务未处于等待一秒消歧状态")
    return {"ok": True, "run_id": run_id, "selected_value": body.selected_value}


@app.post("/api/runs/{run_id}/commit")
async def commit_run_review(run_id: str, body: CommitReviewRequest) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    ok, err = ctx.submit_review_commit(body.model_dump())
    if not ok:
        raise HTTPException(status_code=409, detail=err or "当前任务不允许放行提交")
    return {"ok": True, "run_id": run_id, "approved": body.approved}


@app.post("/api/runs/{run_id}/pause")
async def pause_skill_run(run_id: str) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    if ctx.snapshot.status not in ("running", "awaiting_review"):
        raise HTTPException(status_code=409, detail="当前任务未处于运行状态")
    await ctx.set_paused(True)
    return {"ok": True, "run_id": run_id, "paused": True}


@app.post("/api/runs/{run_id}/resume")
async def resume_skill_run(run_id: str) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    await ctx.set_paused(False)
    return {"ok": True, "run_id": run_id, "paused": False}


@app.post("/api/runs/{run_id}/watch")
async def toggle_skill_run_watch(run_id: str, body: WatchToggleRequest) -> dict[str, Any]:
    ctx = run_manager.get_run(run_id)
    if not ctx:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    await ctx.set_live_watch(body.enabled)
    return {"ok": True, "run_id": run_id, "enabled": body.enabled}


@app.post("/api/runs/{run_id}/abort")
async def abort_skill_run(run_id: str) -> dict[str, Any]:
    ok = run_manager.abort_run(run_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    return {"ok": True, "run_id": run_id, "status": "aborting"}


@app.post("/api/runs/emergency-stop")
async def emergency_stop_runs(request: Request) -> dict[str, Any]:
    reason = "用户触发 50ms 物理急停"
    try:
        body = await request.json()
        if isinstance(body, dict) and body.get("reason"):
            reason = str(body["reason"])
    except Exception:
        pass
    return await run_manager.emergency_stop_all(reason=reason)


# --- Dynamic Island File Drop & Local Staging ---

@app.post("/api/island/match-drop")
async def island_match_drop(body: DropMatchRequest) -> dict[str, Any]:
    matches = match_dropped_files(body.paths)
    return {"paths": body.paths, "matches": matches}


@app.post("/api/files/stage-local")
async def stage_local_files(body: StageLocalRequest) -> dict[str, Any]:
    stage_dir = get_staging_dir()
    staged_paths: list[str] = []
    for item in body.files[:10]:
        safe_name = sanitize_id(Path(item.filename).stem, "file") + Path(item.filename).suffix.lower()
        dest = stage_dir / safe_name
        raw = base64.b64decode(item.content_base64.split(",", 1)[-1])
        dest.write_bytes(raw)
        staged_paths.append(str(dest))
    matches = match_dropped_files(staged_paths)
    return {"paths": staged_paths, "matches": matches}


# --- Local Truth Catalog ---

@app.get("/api/truth-catalog/summary")
async def truth_catalog_summary() -> dict[str, Any]:
    return truth_catalog.summary()


@app.post("/api/truth-catalog/reload")
async def truth_catalog_reload() -> dict[str, Any]:
    return truth_catalog.reload()


@app.post("/api/truth-catalog/open-folder")
async def truth_catalog_open_folder() -> dict[str, Any]:
    target = truth_catalog.catalog_dir
    _open_path_in_os(target)
    return {"ok": True, "opened": str(target)}


# --- Local Cloud AI Channel Config & Test ---

@app.get("/api/ai/config")
async def get_ai_config() -> dict[str, Any]:
    return get_ai_config_response().model_dump()


@app.put("/api/ai/config")
async def put_ai_config(body: AIConfigUpdateRequest) -> dict[str, Any]:
    return update_ai_config(body).model_dump()


@app.post("/api/ai/test")
async def test_ai_slots(body: AITestRequest) -> dict[str, Any]:
    client = CloudAIClient(allow_cloud_ai=True)
    slots = ["text_fast", "text_smart", "vision"] if body.slot == "all" else [body.slot]
    results = []
    for s in slots:
        results.append(await client.test_slot(s))
    return {"ok": all(r.get("ok") for r in results), "results": results}


# --- macOS Native Permissions Proxy ---

@app.get("/api/native/permissions")
async def get_native_permissions() -> dict[str, Any]:
    return await L3GuiCapability().get_permissions()


@app.post("/api/native/open-privacy-settings")
async def open_native_privacy_settings(body: OpenPrivacyRequest) -> dict[str, Any]:
    l3 = L3GuiCapability()
    if l3.is_available():
        return await l3.open_privacy_settings(body.target)
    # Direct macOS fallback even in CLI mode
    if sys.platform == "darwin":
        uri = (
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            if body.target == "accessibility"
            else "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        )
        subprocess.Popen(["open", uri])
        return {"ok": True, "opened": uri}
    raise HTTPException(status_code=400, detail="当前平台不支持 macOS 隐私设置深链")


# --- Built-in Foundation Diagnostics ---

@app.post("/api/diagnostics/run")
async def run_foundation_diagnostics(body: DiagnosticsRequest) -> dict[str, Any]:
    res = await run_diagnostics(body.scope)
    return res.model_dump()


# --- System Helpers ---

def _open_path_in_os(target: Path) -> None:
    if sys.platform == "darwin":
        subprocess.Popen(["open", str(target)])
    elif sys.platform.startswith("linux"):
        subprocess.Popen(["xdg-open", str(target)])
    else:
        subprocess.Popen(["explorer", str(target)])


@app.post("/api/system/open-folder")
async def open_folder(body: OpenFolderRequest) -> dict[str, Any]:
    raw = body.folder_path.strip()
    if not raw:
        raise HTTPException(status_code=400, detail="目录路径不能为空")

    target = expand_user_path(raw)
    home = Path.home().resolve()
    try:
        target.relative_to(home)
    except ValueError as exc:
        raise HTTPException(
            status_code=403,
            detail="仅允许打开当前用户主目录（~）范围内的文件夹",
        ) from exc

    if not target.exists():
        parent = target.parent
        try:
            parent.relative_to(home)
            if parent.exists() and parent.is_dir():
                target = parent
            else:
                raise HTTPException(status_code=404, detail="目标目录不存在")
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="目标目录不存在") from exc

    if not target.is_dir():
        target = target.parent

    _open_path_in_os(target)
    return {"ok": True, "opened": str(target)}


# --- WebSocket Event Stream ---

@app.websocket("/ws/execution")
async def ws_execution(websocket: WebSocket) -> None:
    origin = websocket.headers.get("origin")
    if origin and not is_origin_allowed(origin):
        await websocket.close(code=4403)
        return

    token = websocket.query_params.get("token", "").strip()
    if not token:
        token = _extract_bearer(websocket.headers.get("authorization"))

    if not _token_matches(token):
        await websocket.close(code=4401)
        return

    await websocket.accept()
    await run_manager.register_ws(websocket)
    try:
        active = run_manager.get_active_run()
        if active is not None:
            await websocket.send_json(
                {
                    "type": "run_snapshot",
                    "snapshot": active.snapshot.model_dump(),
                }
            )
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await run_manager.unregister_ws(websocket)
