"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LocalHealthResponse,
  LocalSkillSummary,
  SkillWsEvent,
} from "@/types/skills";

const DEFAULT_BASE_URL = "http://127.0.0.1:8765";
const DEFAULT_WS_URL = "ws://127.0.0.1:8765/ws/execution";
const DEV_TOKEN_STORAGE_KEY = "dawn_dev_bridge_token";

function isLocalDevHost(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1";
}

export interface LocalBridgeState {
  connected: boolean;
  authValid: boolean;
  checking: boolean;
  platform: string | null;
  engineVersion: string | null;
  isNativeInjected: boolean;
  isDevHost: boolean;
  devToken: string;
  setDevToken: (token: string) => void;
  localSkills: LocalSkillSummary[];
  refreshHealth: (force?: boolean) => Promise<boolean>;
  fetchLocal: <T = unknown>(
    path: string,
    init?: RequestInit
  ) => Promise<{ ok: boolean; status: number; data: T | null; error?: string }>;
  connectWs: (
    onEvent: (event: SkillWsEvent) => void,
    onStateChange?: (state: "open" | "closed" | "error") => void
  ) => (() => void) | null;
}

export function useLocalBridge(enabled: boolean): LocalBridgeState {
  const [connected, setConnected] = useState(false);
  const [authValid, setAuthValid] = useState(false);
  const [checking, setChecking] = useState(false);
  const [platform, setPlatform] = useState<string | null>(null);
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [localSkills, setLocalSkills] = useState<LocalSkillSummary[]>([]);
  const [devToken, setDevTokenState] = useState("");
  const [devHost, setDevHost] = useState(false);
  const [nativeInjected, setNativeInjected] = useState(false);

  const probeInFlightRef = useRef(false);

  useEffect(() => {
    const isDev = isLocalDevHost();
    setDevHost(isDev);
    setNativeInjected(Boolean(typeof window !== "undefined" && window.__DAWN_BRIDGE__?.token));
    if (isDev && typeof window !== "undefined") {
      try {
        const stored = window.localStorage.getItem(DEV_TOKEN_STORAGE_KEY) || "";
        if (stored) setDevTokenState(stored);
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  const setDevToken = useCallback((next: string) => {
    const clean = next.trim();
    setDevTokenState(clean);
    if (typeof window !== "undefined") {
      try {
        if (clean) {
          window.localStorage.setItem(DEV_TOKEN_STORAGE_KEY, clean);
        } else {
          window.localStorage.removeItem(DEV_TOKEN_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
    }
  }, []);

  const getBridgeConfig = useCallback(() => {
    if (typeof window !== "undefined" && window.__DAWN_BRIDGE__?.token) {
      return {
        baseUrl: window.__DAWN_BRIDGE__.baseUrl || DEFAULT_BASE_URL,
        wsUrl: window.__DAWN_BRIDGE__.wsUrl || DEFAULT_WS_URL,
        token: window.__DAWN_BRIDGE__.token,
        injected: true,
      };
    }
    return {
      baseUrl: DEFAULT_BASE_URL,
      wsUrl: DEFAULT_WS_URL,
      token: isLocalDevHost() ? devToken : "",
      injected: false,
    };
  }, [devToken]);

  const fetchLocal = useCallback(
    async <T = unknown>(
      path: string,
      init?: RequestInit
    ): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> => {
      const { baseUrl, token } = getBridgeConfig();
      const headers = new Headers(init?.headers);
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      if (init?.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(`${baseUrl}${path}`, {
          ...init,
          headers,
          signal: init?.signal ?? controller.signal,
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as
          | (T & { detail?: string; message?: string; error?: string })
          | null;
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            data: json,
            error:
              json?.detail || json?.message || json?.error || `请求失败 (${res.status})`,
          };
        }
        return { ok: true, status: res.status, data: json };
      } catch {
        return {
          ok: false,
          status: 0,
          data: null,
          error: "无法连接到本机技能引擎（127.0.0.1:8765）",
        };
      } finally {
        clearTimeout(timeoutId);
      }
    },
    [getBridgeConfig]
  );

  const refreshHealth = useCallback(async (force = false): Promise<boolean> => {
    if (!enabled || typeof window === "undefined") return false;
    const { baseUrl, token, injected } = getBridgeConfig();
    setNativeInjected(injected);

    // Avoid noisy ERR_CONNECTION_REFUSED console logs when neither native Mac bridge
    // nor a local dev token is configured (unless the user explicitly clicks re-detect).
    if (!force && !injected && !token) {
      setConnected(false);
      setAuthValid(false);
      setLocalSkills([]);
      return false;
    }

    if (!injected && !isLocalDevHost()) {
      setConnected(false);
      setAuthValid(false);
      setLocalSkills([]);
      return false;
    }

    if (probeInFlightRef.current) return connected;
    probeInFlightRef.current = true;
    setChecking(true);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    try {
      const headers: Record<string, string> = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`${baseUrl}/api/health`, {
        headers,
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) {
        setConnected(false);
        setAuthValid(false);
        setLocalSkills([]);
        return false;
      }
      const data = (await res.json()) as LocalHealthResponse;
      const isUp = Boolean(data?.ok);
      const isAuthed = Boolean(data?.authValid);
      setConnected(isUp);
      setAuthValid(isAuthed);
      setPlatform(data?.platform ?? null);
      setEngineVersion(data?.version ?? null);

      if (isUp && isAuthed) {
        const skillsRes = await fetchLocal<{ skills: LocalSkillSummary[] }>(
          "/api/skills"
        );
        if (skillsRes.ok && skillsRes.data?.skills) {
          setLocalSkills(skillsRes.data.skills);
        }
      } else {
        setLocalSkills([]);
      }
      return isUp && isAuthed;
    } catch {
      // Completely silent degradation for pure web & mobile clients
      setConnected(false);
      setAuthValid(false);
      setLocalSkills([]);
      return false;
    } finally {
      clearTimeout(timer);
      probeInFlightRef.current = false;
      setChecking(false);
    }
  }, [connected, enabled, fetchLocal, getBridgeConfig]);

  useEffect(() => {
    if (!enabled) return;
    void refreshHealth();
    const onFocus = () => {
      void refreshHealth();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [enabled, refreshHealth]);

  const connectWs = useCallback(
    (
      onEvent: (event: SkillWsEvent) => void,
      onStateChange?: (state: "open" | "closed" | "error") => void
    ): (() => void) | null => {
      const { wsUrl, token } = getBridgeConfig();
      if (!token || typeof WebSocket === "undefined") {
        onStateChange?.("error");
        return null;
      }
      let closedManually = false;
      let pingTimer: ReturnType<typeof setInterval> | null = null;
      const url = `${wsUrl}${wsUrl.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        onStateChange?.("error");
        return null;
      }

      ws.onopen = () => {
        onStateChange?.("open");
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send("ping");
            } catch {
              // ignore
            }
          }
        }, 20000);
      };

      ws.onmessage = (evt) => {
        if (evt.data === "pong") return;
        try {
          const parsed = JSON.parse(String(evt.data)) as SkillWsEvent;
          onEvent(parsed);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        if (!closedManually) onStateChange?.("error");
      };

      ws.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (!closedManually) onStateChange?.("closed");
      };

      return () => {
        closedManually = true;
        if (pingTimer) clearInterval(pingTimer);
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    },
    [getBridgeConfig]
  );

  return useMemo(
    () => ({
      connected,
      authValid,
      checking,
      platform,
      engineVersion,
      isNativeInjected: nativeInjected,
      isDevHost: devHost,
      devToken,
      setDevToken,
      localSkills,
      refreshHealth,
      fetchLocal,
      connectWs,
    }),
    [
      connected,
      authValid,
      checking,
      platform,
      engineVersion,
      nativeInjected,
      devHost,
      devToken,
      setDevToken,
      localSkills,
      refreshHealth,
      fetchLocal,
      connectWs,
    ]
  );
}
