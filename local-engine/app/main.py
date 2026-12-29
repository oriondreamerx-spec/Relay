"""FastAPI application for Dawn Local High-Precision Engine (127.0.0.1:8765)."""

from __future__ import annotations

import hmac
import subprocess
import sys
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response

from app.config import (
    ENGINE_VERSION,
    expand_user_path,
    get_bridge_token,
    is_origin_allowed,
)
from app.models import (
    CaptchaSubmitRequest,
    HealthResponse,
    OpenFolderRequest,
    RunStartRequest,
    RunStartResponse,
    SkillConfigUpdate,
)
from app.registry import (
    get_skill_config_response,
    list_skill_summaries,
    load_skill_manifests,
    save_skill_config,
)
from app.runner import run_manager
from skills.batch_download_grades.executor import run_batch_download_grades

app = FastAPI(
    title="Dawn Local High-Precision Engine",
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


@app.get("/api/health", response_model=HealthResponse)
async def health(request: Request) -> HealthResponse:
    token = _extract_bearer(request.headers.get("authorization"))
    return HealthResponse(
        ok=True,
        version=ENGINE_VERSION,
        platform=sys.platform,
        requiresAuth=True,
        authValid=_token_matches(token),
    )


@app.get("/api/skills")
async def list_skills() -> dict[str, Any]:
    skills = list_skill_summaries()
    return {"skills": [s.model_dump() for s in skills]}


@app.get("/api/skills/{skill_id}/config")
async def get_skill_config(skill_id: str) -> dict[str, Any]:
    manifests = load_skill_manifests()
    if skill_id not in manifests:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    return get_skill_config_response(skill_id).model_dump()


@app.put("/api/skills/{skill_id}/config")
async def put_skill_config(skill_id: str, body: SkillConfigUpdate) -> dict[str, Any]:
    manifests = load_skill_manifests()
    if skill_id not in manifests:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")
    saved = save_skill_config(skill_id, body)
    return saved.model_dump()


@app.post("/api/skills/{skill_id}/run", response_model=RunStartResponse)
async def start_skill_run(skill_id: str, body: RunStartRequest) -> RunStartResponse:
    manifests = load_skill_manifests()
    if skill_id not in manifests:
        raise HTTPException(status_code=404, detail=f"未找到本地技能：{skill_id}")

    if skill_id != "batch_download_grades":
        raise HTTPException(status_code=400, detail=f"暂不支持运行技能：{skill_id}")

    try:
        ctx = await run_manager.start_run(
            skill_id=skill_id,
            params=body.params,
            executor=run_batch_download_grades,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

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

    payload = body.model_dump()
    accepted = ctx.submit_captcha_response(payload)
    if not accepted:
        raise HTTPException(status_code=409, detail="当前任务未处于等待验证码或手动登录状态")
    return {"ok": True, "run_id": run_id, "action": body.action}


@app.post("/api/runs/{run_id}/abort")
async def abort_skill_run(run_id: str) -> dict[str, Any]:
    ok = run_manager.abort_run(run_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到对应的运行记录")
    return {"ok": True, "run_id": run_id, "status": "aborting"}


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
        # Fall back to nearest existing parent inside home if target hasn't been created yet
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

    if sys.platform == "darwin":
        subprocess.Popen(["open", str(target)])
    elif sys.platform.startswith("linux"):
        subprocess.Popen(["xdg-open", str(target)])
    else:
        subprocess.Popen(["explorer", str(target)])

    return {"ok": True, "opened": str(target)}


@app.websocket("/ws/execution")
async def ws_execution(websocket: WebSocket) -> None:
    origin = websocket.headers.get("origin")
    if origin and not is_origin_allowed(origin):
        await websocket.close(code=4403)
        return

    token = websocket.query_params.get("token", "").strip()
    if not token:
        auth_header = websocket.headers.get("authorization")
        token = _extract_bearer(auth_header)

    if not _token_matches(token):
        await websocket.close(code=4401)
        return

    await websocket.accept()
    await run_manager.register_ws(websocket)
    try:
        # Send active run snapshot immediately upon reconnect if one exists
        active = run_manager.get_active_run()
        if active is not None:
            await websocket.send_json(
                {
                    "type": "run_snapshot",
                    "snapshot": active.snapshot.model_dump(),
                }
            )
        while True:
            # Keep connection alive; ignore client pings or echo pong
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await run_manager.unregister_ws(websocket)
