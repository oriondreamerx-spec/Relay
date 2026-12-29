export type TaskStatus = "todo" | "waiting" | "done" | "archived";
export type WaitingType = "external" | "approval";
export type MatterStatus = "active" | "completed" | "archived";

export interface Matter {
  id: string;
  title: string;
  status: MatterStatus;
  is_template: boolean;
  template_steps: string[];
  created_at: string;
  updated_at: string;
}

export interface Person {
  id: string;
  name: string;
  aliases: string[];
  role_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  title: string;
  matter_id: string | null;
  person_id: string | null;
  status: TaskStatus;
  waiting_type: WaitingType | null;
  is_today_focus: boolean;
  due_time: string | null;
  due_time_label: string | null;
  waiting_since: string | null;
  follow_up_date: string | null;
  first_seen_date: string;
  completed_at: string | null;
  cancel_reason: string | null;
  note: string | null;
  sort_order?: number | null;
  created_at: string;
  updated_at: string;
}

export interface ContextLog {
  id: string;
  matter_id: string | null;
  person_id: string | null;
  stream_event_id: string | null;
  content: string;
  created_at: string;
}

export interface RollbackMatterSnapshot {
  id: string;
  title: string;
  status: MatterStatus;
}

export interface RollbackSnapshot {
  updated_tasks_before: Task[];
  updated_matters_before?: RollbackMatterSnapshot[];
  created_task_ids: string[];
  created_log_ids: string[];
  created_matter_ids: string[];
  created_person_ids: string[];
}

export interface StreamEvent {
  id: string;
  raw_input: string;
  ai_summary: string | null;
  model_used: string | null;
  patch_payload: Record<string, unknown>;
  rollback_snapshot: RollbackSnapshot;
  is_reverted: boolean;
  created_at: string;
}

export interface ClarificationOption {
  task_id: string;
  title: string;
  matter_name?: string | null;
}

export interface ActiveStreamContext {
  type: "matter" | "person";
  id: string;
  name: string;
  status?: MatterStatus;
}

export interface DispatcherOperation {
  action: "create_task" | "update_task" | "append_log" | "update_matter";
  task_id?: string | null;
  matter_id?: string | null;
  title?: string | null;
  matter_name?: string | null;
  matter_status?: MatterStatus | null;
  person_name?: string | null;
  status?: TaskStatus | null;
  waiting_type?: WaitingType | null;
  is_today_focus?: boolean | null;
  due_time?: string | null;
  due_time_label?: string | null;
  follow_up_date?: string | null;
  first_seen_date?: string | null;
  cancel_reason?: string | null;
  note?: string | null;
  log_content?: string | null;
}

export interface DispatcherResult {
  needs_clarification: boolean;
  clarification_question?: string | null;
  clarification_options?: ClarificationOption[] | null;
  summary: string;
  operations: DispatcherOperation[];
}

export interface StreamExecutionStats {
  created_tasks: number;
  updated_tasks: number;
  updated_matters?: number;
  created_logs: number;
  created_matters: number;
  created_people: number;
}

export interface StreamApiResponse {
  needs_clarification?: boolean;
  clarification_question?: string | null;
  clarification_options?: ClarificationOption[];
  event_id?: string;
  summary?: string;
  operations_count?: number;
  affected_views?: string[];
  affected_task_ids?: string[];
  archived_matter_ids?: string[];
  stats?: StreamExecutionStats;
  error?: string;
  code?: string;
}

export interface WorkspaceSnapshot {
  tasks: Task[];
  matters: Matter[];
  templates: Matter[];
  people: Person[];
  contextLogs: ContextLog[];
  streamEvents: StreamEvent[];
  streamEventCount?: number;
  serverDate: string;
  timezone: string;
  userId?: string;
  userEmail?: string;
  displayName?: string | null;
  hasAsrModel?: boolean;
}
