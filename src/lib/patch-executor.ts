import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DispatcherOperation,
  DispatcherResult,
  MatterStatus,
  RollbackMatterSnapshot,
  RollbackSnapshot,
  Task,
} from "@/types/relay";

export interface ExecutionResult {
  event_id: string;
  summary: string;
  operations_count: number;
  affected_views: string[];
  affected_task_ids: string[];
  archived_matter_ids: string[];
  stats: {
    created_tasks: number;
    updated_tasks: number;
    updated_matters: number;
    created_logs: number;
    created_matters: number;
    created_people: number;
  };
}

export class PatchNotFoundError extends Error {
  readonly status = 404;
  readonly code = "NOT_FOUND";
  constructor(message = "未找到对应的操作事件") {
    super(message);
    this.name = "PatchNotFoundError";
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val?: string | null): val is string {
  return typeof val === "string" && UUID_REGEX.test(val.trim());
}

function normalizeDueTime(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const isoLocal = trimmed.replace(" ", "T");
  const m = isoLocal.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/);
  if (m) {
    const withSec = m[2] ? isoLocal : `${isoLocal}:00`;
    const d = new Date(`${withSec}+08:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

export async function executePatchWithSnapshot(params: {
  supabase: SupabaseClient;
  userId: string;
  rawInput: string;
  modelUsed: string;
  result: DispatcherResult;
}): Promise<ExecutionResult> {
  const { supabase, userId } = params;
  const operations = params.result.operations ?? [];

  const snapshot: RollbackSnapshot = {
    updated_tasks_before: [],
    updated_matters_before: [],
    created_task_ids: [],
    created_log_ids: [],
    created_matter_ids: [],
    created_person_ids: [],
  };

  // Load current user's matters (active + archived) and people for deduplication & alias matching
  const [mattersRes, peopleRes] = await Promise.all([
    supabase
      .from("matters")
      .select("id, title, status")
      .eq("user_id", userId)
      .eq("is_template", false),
    supabase
      .from("people")
      .select("id, name, aliases")
      .eq("user_id", userId),
  ]);

  const allMattersList: Array<{ id: string; title: string; status: MatterStatus }> =
    (mattersRes.data ?? []) as Array<{
      id: string;
      title: string;
      status: MatterStatus;
    }>;
  const peopleList = peopleRes.data ?? [];

  const resolveOrCreateMatter = async (
    matterName?: string | null,
    explicitMatterId?: string | null
  ): Promise<string | null> => {
    if (isUuid(explicitMatterId)) {
      const owned = allMattersList.find((m) => m.id === explicitMatterId);
      if (owned) return owned.id;
    }

    const clean = matterName?.trim();
    if (!clean) return null;

    const existing = allMattersList.find(
      (m) =>
        m.status !== "archived" &&
        m.title.toLowerCase() === clean.toLowerCase()
    );
    if (existing) return existing.id;

    const { data, error } = await supabase
      .from("matters")
      .insert({
        user_id: userId,
        title: clean,
        status: "active",
        is_template: false,
      })
      .select("id, title, status")
      .single();

    if (error || !data) {
      throw new Error(`创建事项「${clean}」失败：${error?.message}`);
    }
    allMattersList.push(
      data as { id: string; title: string; status: MatterStatus }
    );
    snapshot.created_matter_ids.push(data.id);
    return data.id;
  };

  const resolveOrCreatePerson = async (
    personName?: string | null
  ): Promise<string | null> => {
    const clean = personName?.trim();
    if (!clean) return null;

    const lower = clean.toLowerCase();
    const existing = peopleList.find(
      (p) =>
        p.name.toLowerCase() === lower ||
        (Array.isArray(p.aliases) &&
          p.aliases.some((a: string) => a.toLowerCase() === lower))
    );
    if (existing) return existing.id;

    const { data, error } = await supabase
      .from("people")
      .insert({ user_id: userId, name: clean, aliases: [] })
      .select("id, name, aliases")
      .single();

    if (error || !data) {
      const retry = await supabase
        .from("people")
        .select("id, name, aliases")
        .eq("user_id", userId)
        .eq("name", clean)
        .maybeSingle();
      if (retry.data) {
        peopleList.push(retry.data);
        return retry.data.id;
      }
      throw new Error(`创建协作人「${clean}」失败：${error?.message}`);
    }
    peopleList.push(data);
    snapshot.created_person_ids.push(data.id);
    return data.id;
  };

  // Pre-create stream_event so context_logs can reference stream_event_id
  const { data: eventRow, error: eventErr } = await supabase
    .from("stream_events")
    .insert({
      user_id: userId,
      raw_input: params.rawInput,
      ai_summary: params.result.summary,
      model_used: params.modelUsed,
      patch_payload: params.result,
      rollback_snapshot: snapshot,
      is_reverted: false,
    })
    .select("id")
    .single();

  if (eventErr || !eventRow) {
    throw new Error(`记录事件日志失败：${eventErr?.message}`);
  }

  const eventId = eventRow.id as string;

  // Step 1: Read-before-write for all valid UUID update_task targets owned by userId
  const updateIds = Array.from(
    new Set(
      operations
        .filter((op) => op.action === "update_task" && isUuid(op.task_id))
        .map((op) => op.task_id!.trim())
    )
  );

  const existingTaskMap = new Map<string, Task>();
  if (updateIds.length > 0) {
    const { data: beforeRows, error: beforeErr } = await supabase
      .from("tasks")
      .select("*")
      .eq("user_id", userId)
      .in("id", updateIds);

    if (beforeErr) {
      throw new Error(`读取任务快照失败：${beforeErr.message}`);
    }

    for (const row of (beforeRows ?? []) as Task[]) {
      snapshot.updated_tasks_before.push(row);
      existingTaskMap.set(row.id, row);
    }
  }

  const affectedViews = new Set<string>(["today"]);
  const archivedMatterIds: string[] = [];
  const snapshottedTaskIds = new Set<string>(existingTaskMap.keys());
  const snapshottedMatterIds = new Set<string>();
  let executedCount = 0;
  let skippedInvalidRefs = 0;

  // Step 2: Execute each operation deterministically
  for (const op of operations) {
    if (op.action === "create_task") {
      await handleCreateTask(op);
    } else if (op.action === "update_task") {
      await handleUpdateTask(op);
    } else if (op.action === "append_log") {
      await handleAppendLog(op);
    } else if (op.action === "update_matter") {
      await handleUpdateMatter(op);
    }
  }

  async function handleCreateTask(op: DispatcherOperation) {
    const title = op.title?.trim();
    if (!title) return;

    const matterId = await resolveOrCreateMatter(op.matter_name, op.matter_id);
    const personId = await resolveOrCreatePerson(op.person_name);
    const status = op.status ?? "todo";
    const nowIso = new Date().toISOString();

    const insertPayload: Record<string, unknown> = {
      user_id: userId,
      title,
      matter_id: matterId,
      person_id: personId,
      status,
      waiting_type:
        status === "waiting" ? op.waiting_type ?? "external" : null,
      is_today_focus: op.is_today_focus ?? Boolean(op.due_time),
      due_time: normalizeDueTime(op.due_time),
      due_time_label: op.due_time_label || null,
      waiting_since: status === "waiting" ? nowIso : null,
      follow_up_date: op.follow_up_date || null,
      completed_at: status === "done" ? nowIso : null,
      cancel_reason: status === "archived" ? op.cancel_reason || null : null,
      note: op.note?.trim() || null,
    };

    if (op.first_seen_date && /^\d{4}-\d{2}-\d{2}$/.test(op.first_seen_date)) {
      insertPayload.first_seen_date = op.first_seen_date;
    }

    const { data, error } = await supabase
      .from("tasks")
      .insert(insertPayload)
      .select("id")
      .single();

    if (error || !data) {
      throw new Error(`创建任务「${title}」失败：${error?.message}`);
    }

    snapshot.created_task_ids.push(data.id);
    executedCount++;
    if (status === "waiting") affectedViews.add("waiting");
    if (matterId) affectedViews.add("matters");
    if (personId) affectedViews.add("people");
  }

  async function handleUpdateTask(op: DispatcherOperation) {
    if (!isUuid(op.task_id)) {
      skippedInvalidRefs++;
      return;
    }
    const before = existingTaskMap.get(op.task_id.trim());
    if (!before) {
      skippedInvalidRefs++;
      return;
    }

    const patch: Record<string, unknown> = {};
    const nowIso = new Date().toISOString();

    if (op.title?.trim()) patch.title = op.title.trim();
    if (op.matter_name || op.matter_id) {
      const resolvedMatter = await resolveOrCreateMatter(
        op.matter_name,
        op.matter_id
      );
      if (resolvedMatter) {
        patch.matter_id = resolvedMatter;
        affectedViews.add("matters");
      }
    }
    if (op.person_name) {
      patch.person_id = await resolveOrCreatePerson(op.person_name);
      affectedViews.add("people");
    }
    if (typeof op.is_today_focus === "boolean") {
      patch.is_today_focus = op.is_today_focus;
    }
    if (op.due_time !== undefined && op.due_time !== null) {
      patch.due_time = normalizeDueTime(op.due_time);
    }
    if (op.due_time_label !== undefined && op.due_time_label !== null) {
      patch.due_time_label = op.due_time_label;
    }
    if (op.follow_up_date !== undefined && op.follow_up_date !== null) {
      patch.follow_up_date = op.follow_up_date;
    }
    if (typeof op.note === "string" && op.note.trim()) {
      const incomingNote = op.note.trim();
      const existingNote = before.note?.trim() || "";
      if (!existingNote) {
        patch.note = incomingNote;
      } else if (!existingNote.includes(incomingNote)) {
        patch.note = `${existingNote}\n${incomingNote}`;
      }
    }

    if (op.status) {
      patch.status = op.status;
      if (op.status === "waiting") {
        patch.waiting_type = op.waiting_type ?? before.waiting_type ?? "external";
        if (before.status !== "waiting" || !before.waiting_since) {
          patch.waiting_since = nowIso;
        }
        patch.completed_at = null;
        affectedViews.add("waiting");
      } else if (op.status === "done") {
        patch.completed_at = nowIso;
        patch.waiting_since = null;
        patch.waiting_type = null;
        patch.is_today_focus = false;
      } else if (op.status === "archived") {
        patch.cancel_reason = op.cancel_reason || "已取消/无需跟进";
        patch.waiting_since = null;
        patch.waiting_type = null;
        patch.is_today_focus = false;
      } else if (op.status === "todo") {
        patch.waiting_since = null;
        patch.waiting_type = null;
        patch.completed_at = null;
      }
    }

    if (Object.keys(patch).length === 0) return;

    const { error } = await supabase
      .from("tasks")
      .update(patch)
      .eq("id", before.id)
      .eq("user_id", userId);

    if (error) {
      throw new Error(`更新任务失败：${error.message}`);
    }

    executedCount++;
    if (before.status === "waiting") affectedViews.add("waiting");
    if (before.matter_id) affectedViews.add("matters");
    if (before.person_id) affectedViews.add("people");
  }

  async function handleAppendLog(op: DispatcherOperation) {
    const content = op.log_content?.trim();
    if (!content) return;

    const matterId = await resolveOrCreateMatter(op.matter_name, op.matter_id);
    const personId = await resolveOrCreatePerson(op.person_name);

    const { data, error } = await supabase
      .from("context_logs")
      .insert({
        user_id: userId,
        matter_id: matterId,
        person_id: personId,
        stream_event_id: eventId,
        content,
      })
      .select("id")
      .single();

    if (error || !data) {
      throw new Error(`写入脉络日志失败：${error?.message}`);
    }

    snapshot.created_log_ids.push(data.id);
    executedCount++;
    if (matterId) affectedViews.add("matters");
    if (personId) affectedViews.add("people");
  }

  async function handleUpdateMatter(op: DispatcherOperation) {
    const targetName = (op.matter_name || op.title || "").trim();
    const matched =
      (isUuid(op.matter_id)
        ? allMattersList.find((m) => m.id === op.matter_id!.trim())
        : undefined) ||
      (targetName
        ? allMattersList.find(
            (m) => m.title.toLowerCase() === targetName.toLowerCase()
          )
        : undefined);

    if (!matched) {
      skippedInvalidRefs++;
      return;
    }

    const nextStatus = op.matter_status ?? undefined;
    const nextTitle =
      op.title?.trim() && op.title.trim() !== matched.title
        ? op.title.trim()
        : undefined;

    const patch: Record<string, unknown> = {};
    if (nextStatus && nextStatus !== matched.status) {
      patch.status = nextStatus;
    }
    if (nextTitle) {
      patch.title = nextTitle;
    }
    if (Object.keys(patch).length === 0) return;

    if (!snapshottedMatterIds.has(matched.id)) {
      snapshottedMatterIds.add(matched.id);
      const beforeSnap: RollbackMatterSnapshot = {
        id: matched.id,
        title: matched.title,
        status: matched.status,
      };
      snapshot.updated_matters_before = snapshot.updated_matters_before ?? [];
      snapshot.updated_matters_before.push(beforeSnap);
    }

    const { error } = await supabase
      .from("matters")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", matched.id)
      .eq("user_id", userId);

    if (error) {
      throw new Error(`更新事项「${matched.title}」失败：${error.message}`);
    }

    const prevStatus = matched.status;
    if (nextStatus) matched.status = nextStatus;
    if (nextTitle) matched.title = nextTitle;

    if (nextStatus === "archived" && prevStatus !== "archived") {
      archivedMatterIds.push(matched.id);
      const { data: pinnedTasks } = await supabase
        .from("tasks")
        .select("*")
        .eq("user_id", userId)
        .eq("matter_id", matched.id)
        .eq("is_today_focus", true)
        .in("status", ["todo", "waiting"]);

      const pinned = (pinnedTasks ?? []) as Task[];
      if (pinned.length > 0) {
        for (const t of pinned) {
          if (!snapshottedTaskIds.has(t.id)) {
            snapshottedTaskIds.add(t.id);
            snapshot.updated_tasks_before.push(t);
          }
        }
        await supabase
          .from("tasks")
          .update({ is_today_focus: false })
          .eq("user_id", userId)
          .in(
            "id",
            pinned.map((t) => t.id)
          );
        affectedViews.add("today");
      }

      const { data: logRow } = await supabase
        .from("context_logs")
        .insert({
          user_id: userId,
          matter_id: matched.id,
          stream_event_id: eventId,
          content: "已归档该事项",
        })
        .select("id")
        .single();
      if (logRow?.id) {
        snapshot.created_log_ids.push(logRow.id);
      }
    } else if (nextStatus === "active" && prevStatus === "archived") {
      const { data: logRow } = await supabase
        .from("context_logs")
        .insert({
          user_id: userId,
          matter_id: matched.id,
          stream_event_id: eventId,
          content: "已从归档恢复至进行中",
        })
        .select("id")
        .single();
      if (logRow?.id) {
        snapshot.created_log_ids.push(logRow.id);
      }
    }

    executedCount++;
    affectedViews.add("matters");
  }

  // Step 3: Persist final rollback snapshot into stream_events
  const finalSummary =
    skippedInvalidRefs > 0
      ? `${params.result.summary || `已执行 ${executedCount} 项变更`}（已安全跳过 ${skippedInvalidRefs} 条无效引用）`
      : params.result.summary || `已执行 ${executedCount} 项变更`;

  const { error: snapErr } = await supabase
    .from("stream_events")
    .update({ rollback_snapshot: snapshot, ai_summary: finalSummary })
    .eq("id", eventId)
    .eq("user_id", userId);

  if (snapErr) {
    throw new Error(`保存回滚快照失败：${snapErr.message}`);
  }

  const affectedTaskIds = Array.from(
    new Set([
      ...snapshot.created_task_ids,
      ...snapshot.updated_tasks_before.map((t) => t.id),
    ])
  );

  return {
    event_id: eventId,
    summary: finalSummary,
    operations_count: executedCount,
    affected_views: Array.from(affectedViews),
    affected_task_ids: affectedTaskIds,
    archived_matter_ids: archivedMatterIds,
    stats: {
      created_tasks: snapshot.created_task_ids.length,
      updated_tasks: snapshot.updated_tasks_before.length,
      updated_matters: snapshot.updated_matters_before?.length ?? 0,
      created_logs: snapshot.created_log_ids.length,
      created_matters: snapshot.created_matter_ids.length,
      created_people: snapshot.created_person_ids.length,
    },
  };
}

export async function undoStreamEvent(
  supabase: SupabaseClient,
  userId: string,
  eventId: string
): Promise<{
  already_reverted: boolean;
  reverted_summary: string;
}> {
  const { data: eventRow, error } = await supabase
    .from("stream_events")
    .select("*")
    .eq("id", eventId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !eventRow) {
    throw new PatchNotFoundError("未找到对应的操作事件");
  }

  if (eventRow.is_reverted) {
    return {
      already_reverted: true,
      reverted_summary: "该操作此前已撤销",
    };
  }

  const snap = (eventRow.rollback_snapshot || {}) as Partial<RollbackSnapshot>;

  // 1. Delete created context_logs
  if (snap.created_log_ids && snap.created_log_ids.length > 0) {
    const { error: delLogErr } = await supabase
      .from("context_logs")
      .delete()
      .eq("user_id", userId)
      .in("id", snap.created_log_ids);
    if (delLogErr) throw new Error(`回滚日志失败：${delLogErr.message}`);
  }

  // 2. Delete created tasks
  if (snap.created_task_ids && snap.created_task_ids.length > 0) {
    const { error: delTaskErr } = await supabase
      .from("tasks")
      .delete()
      .eq("user_id", userId)
      .in("id", snap.created_task_ids);
    if (delTaskErr) throw new Error(`回滚新建任务失败：${delTaskErr.message}`);
  }

  // 3. Restore updated tasks to their exact pre-change state
  if (snap.updated_tasks_before && snap.updated_tasks_before.length > 0) {
    for (const oldTask of snap.updated_tasks_before) {
      const { id, ...fields } = oldTask;
      const { error: restoreErr } = await supabase
        .from("tasks")
        .update(fields)
        .eq("id", id)
        .eq("user_id", userId);
      if (restoreErr) {
        throw new Error(`恢复任务「${oldTask.title}」失败：${restoreErr.message}`);
      }
    }
  }

  // 3.5. Restore updated matters to their exact pre-change state
  if (snap.updated_matters_before && snap.updated_matters_before.length > 0) {
    for (const oldMatter of snap.updated_matters_before) {
      const { error: restoreMatterErr } = await supabase
        .from("matters")
        .update({
          title: oldMatter.title,
          status: oldMatter.status,
          updated_at: new Date().toISOString(),
        })
        .eq("id", oldMatter.id)
        .eq("user_id", userId);
      if (restoreMatterErr) {
        throw new Error(
          `恢复事项「${oldMatter.title}」失败：${restoreMatterErr.message}`
        );
      }
    }
  }

  // 4. Clean up newly created matters if no remaining tasks reference them
  if (snap.created_matter_ids && snap.created_matter_ids.length > 0) {
    for (const matterId of snap.created_matter_ids) {
      const { count } = await supabase
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("matter_id", matterId);
      if ((count ?? 0) === 0) {
        await supabase
          .from("matters")
          .delete()
          .eq("id", matterId)
          .eq("user_id", userId);
      }
    }
  }

  // 5. Clean up newly created people if no remaining tasks reference them
  if (snap.created_person_ids && snap.created_person_ids.length > 0) {
    for (const personId of snap.created_person_ids) {
      const { count } = await supabase
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("person_id", personId);
      if ((count ?? 0) === 0) {
        await supabase
          .from("people")
          .delete()
          .eq("id", personId)
          .eq("user_id", userId);
      }
    }
  }

  // 6. Mark event as reverted
  const { error: markErr } = await supabase
    .from("stream_events")
    .update({ is_reverted: true })
    .eq("id", eventId)
    .eq("user_id", userId);

  if (markErr) {
    throw new Error(`标记撤销状态失败：${markErr.message}`);
  }

  return {
    already_reverted: false,
    reverted_summary: `已完整撤销：${eventRow.ai_summary || "上次变更"}`,
  };
}
