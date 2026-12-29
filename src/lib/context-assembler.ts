import type { SupabaseClient } from "@supabase/supabase-js";
import { getNowContext } from "@/lib/date";
import type { ActiveStreamContext } from "@/types/relay";

export interface AssembledContext {
  now: ReturnType<typeof getNowContext>;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    matter_id: string | null;
    matter_title: string | null;
    person_id: string | null;
    person_name: string | null;
    due_time_label: string | null;
    waiting_since: string | null;
    first_seen_date: string;
  }>;
  matters: Array<{ id: string; title: string }>;
  archivedMatters: Array<{ id: string; title: string }>;
  people: Array<{ id: string; name: string; aliases: string[] }>;
}

export async function assembleActiveContext(
  supabase: SupabaseClient,
  userId: string
): Promise<AssembledContext> {
  const now = getNowContext();

  const [tasksRes, mattersRes, archivedMattersRes, peopleRes] =
    await Promise.all([
      supabase
        .from("tasks")
        .select(
          "id, title, status, matter_id, person_id, due_time_label, waiting_since, first_seen_date"
        )
        .eq("user_id", userId)
        .in("status", ["todo", "waiting"])
        .order("created_at", { ascending: false }),
      supabase
        .from("matters")
        .select("id, title")
        .eq("user_id", userId)
        .neq("status", "archived")
        .eq("is_template", false)
        .order("updated_at", { ascending: false }),
      supabase
        .from("matters")
        .select("id, title")
        .eq("user_id", userId)
        .eq("status", "archived")
        .eq("is_template", false)
        .order("updated_at", { ascending: false })
        .limit(50),
      supabase
        .from("people")
        .select("id, name, aliases")
        .eq("user_id", userId)
        .order("name", { ascending: true }),
    ]);

  if (tasksRes.error) {
    throw new Error(`拉取活跃任务失败：${tasksRes.error.message}`);
  }
  if (mattersRes.error) {
    throw new Error(`拉取活跃事项失败：${mattersRes.error.message}`);
  }
  if (archivedMattersRes.error) {
    throw new Error(`拉取已归档事项失败：${archivedMattersRes.error.message}`);
  }
  if (peopleRes.error) {
    throw new Error(`拉取协作人失败：${peopleRes.error.message}`);
  }

  const matters = mattersRes.data ?? [];
  const archivedMatters = archivedMattersRes.data ?? [];
  const people = peopleRes.data ?? [];
  const matterMap = new Map(
    [...matters, ...archivedMatters].map((m) => [m.id, m.title])
  );
  const personMap = new Map(people.map((p) => [p.id, p.name]));

  const tasks = (tasksRes.data ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    matter_id: t.matter_id,
    matter_title: t.matter_id ? matterMap.get(t.matter_id) ?? null : null,
    person_id: t.person_id,
    person_name: t.person_id ? personMap.get(t.person_id) ?? null : null,
    due_time_label: t.due_time_label,
    waiting_since: t.waiting_since,
    first_seen_date: t.first_seen_date,
  }));

  return { now, tasks, matters, archivedMatters, people };
}

export function formatContextForPrompt(
  ctx: AssembledContext,
  rawInput: string,
  clarificationOverride?: { selected_task_id?: string },
  activeContext?: ActiveStreamContext | null
): string {
  const sections = [
    "【当前活跃事项列表 (matters)】",
    JSON.stringify(ctx.matters, null, 2),
  ];

  if (ctx.archivedMatters.length > 0) {
    sections.push(
      "",
      "【已归档事项列表 (archived_matters，仅在用户要求恢复/取消归档时匹配)】",
      JSON.stringify(ctx.archivedMatters, null, 2)
    );
  }

  sections.push(
    "",
    "【当前协作人及别名表 (people)】",
    JSON.stringify(ctx.people, null, 2),
    "",
    "【当前活跃任务库 (tasks, status in todo/waiting)】",
    JSON.stringify(ctx.tasks, null, 2)
  );

  if (activeContext && activeContext.name?.trim()) {
    if (activeContext.type === "matter") {
      const statusText =
        activeContext.status === "archived"
          ? "已归档(archived)"
          : "进行中(active)";
      sections.push(
        "",
        "【用户当前正在查看的界面上下文】",
        `用户正打开事项详情抽屉：「${activeContext.name}」（matter_id: ${activeContext.id}，当前状态：${statusText}）。若用户使用“这个/该事项/当前事项/把它”或直接说“归档/恢复”等未点名指令，默认指代此事项。`
      );
    } else if (activeContext.type === "person") {
      sections.push(
        "",
        "【用户当前正在查看的界面上下文】",
        `用户正查看协作人：「${activeContext.name}」（person_id: ${activeContext.id}）。若用户使用“他/她/这个人”等指代词，默认指代此协作人。`
      );
    }
  }

  sections.push("", "【用户本次输入】", rawInput);

  if (clarificationOverride?.selected_task_id) {
    const pickedTask = ctx.tasks.find(
      (t) => t.id === clarificationOverride.selected_task_id
    );
    const pickedMatter =
      ctx.matters.find(
        (m) => m.id === clarificationOverride.selected_task_id
      ) ||
      ctx.archivedMatters.find(
        (m) => m.id === clarificationOverride.selected_task_id
      );

    if (pickedTask) {
      sections.push(
        "",
        "【用户歧义确认结果（请直接针对该任务执行，不要再次提问）】",
        `用户已明确指定目标任务 task_id = ${pickedTask.id}（标题：${pickedTask.title}）`
      );
    } else if (pickedMatter) {
      sections.push(
        "",
        "【用户歧义确认结果（请直接针对该事项执行，不要再次提问）】",
        `用户已明确指定目标事项 matter_id = ${pickedMatter.id}（名称：${pickedMatter.title}）`
      );
    } else {
      sections.push(
        "",
        "【用户歧义确认结果（请直接针对该目标执行，不要再次提问）】",
        `用户已明确指定目标 id = ${clarificationOverride.selected_task_id}`
      );
    }
  }

  return sections.join("\n");
}
