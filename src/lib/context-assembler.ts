import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getNowContext } from "@/lib/date";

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
  people: Array<{ id: string; name: string; aliases: string[] }>;
}

export async function assembleActiveContext(): Promise<AssembledContext> {
  const supabase = getSupabaseAdmin();
  const now = getNowContext();

  const [tasksRes, mattersRes, peopleRes] = await Promise.all([
    supabase
      .from("tasks")
      .select(
        "id, title, status, matter_id, person_id, due_time_label, waiting_since, first_seen_date"
      )
      .in("status", ["todo", "waiting"])
      .order("created_at", { ascending: false }),
    supabase
      .from("matters")
      .select("id, title")
      .eq("status", "active")
      .eq("is_template", false)
      .order("updated_at", { ascending: false }),
    supabase
      .from("people")
      .select("id, name, aliases")
      .order("name", { ascending: true }),
  ]);

  if (tasksRes.error) {
    throw new Error(`拉取活跃任务失败：${tasksRes.error.message}`);
  }
  if (mattersRes.error) {
    throw new Error(`拉取活跃事项失败：${mattersRes.error.message}`);
  }
  if (peopleRes.error) {
    throw new Error(`拉取协作人失败：${peopleRes.error.message}`);
  }

  const matters = mattersRes.data ?? [];
  const people = peopleRes.data ?? [];
  const matterMap = new Map(matters.map((m) => [m.id, m.title]));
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

  return { now, tasks, matters, people };
}

export function formatContextForPrompt(
  ctx: AssembledContext,
  rawInput: string,
  clarificationOverride?: { selected_task_id?: string }
): string {
  const sections = [
    "【当前活跃事项列表 (matters)】",
    JSON.stringify(ctx.matters, null, 2),
    "",
    "【当前协作人及别名表 (people)】",
    JSON.stringify(ctx.people, null, 2),
    "",
    "【当前活跃任务库 (tasks, status in todo/waiting)】",
    JSON.stringify(ctx.tasks, null, 2),
    "",
    "【用户本次输入】",
    rawInput,
  ];

  if (clarificationOverride?.selected_task_id) {
    const picked = ctx.tasks.find(
      (t) => t.id === clarificationOverride.selected_task_id
    );
    sections.push(
      "",
      "【用户歧义确认结果（请直接针对该任务执行，不要再次提问）】",
      `用户已明确指定目标任务 task_id = ${clarificationOverride.selected_task_id}` +
        (picked ? `（标题：${picked.title}）` : "")
    );
  }

  return sections.join("\n");
}
