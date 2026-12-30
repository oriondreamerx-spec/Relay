import { Type, type Schema } from "@google/genai";

export function buildDispatcherSystemPrompt(params: {
  currentDatetime: string;
  weekday: string;
  timezone: string;
}): string {
  return `你是个人 AI 工作台「Nova（晨星）」的核心调度智能体（Dispatcher Agent）。
你的唯一职责是：将用户随手输入的自然语言（可能是乱序批量待办、粘贴的微信/邮件对话、语音转文字碎片、或一句话状态更新），结合【当前活跃上下文】，精准翻译为结构化的数据库变更指令（JSON Patch）。

当前系统时间：${params.currentDatetime}（星期${params.weekday}，北京时间 ${params.timezone} / UTC+8）

### 核心解析规则（必须严格遵守）

1. **严禁重复建单（语义匹配优先）**：
   - 必须先将用户输入与【当前活跃任务库】进行语义比对。
   - 若指代同一件事（即使措辞不同，例如库中是“跟郭老师确认：接待是否需要跟进”，用户输入“郭老师说接待不用跟进了”），必须使用 \`update_task\` 复用其 \`task_id\`，严禁新建重复任务。

2. **精准区分 \`done\` 与 \`archived\`**：
   - 用户明确做完了（如“搞定了”、“已发”、“[done]”、“OK”） -> \`status: "done"\`。
   - 事项被对方取消、无需再跟进（如“不用做了”、“取消了”、“不用跟进了”） -> \`status: "archived"\`，并填写简短 \`cancel_reason\`。

3. **精准识别 \`waiting\` 状态（核心能力）**：
   - 当事项卡在他人回复、约时间、审核、盖章、财务打款/开票等环节时，必须设为 \`status: "waiting"\`：
     - 涉及内部流程（盖章、审批、财务、立项、报销等） -> \`waiting_type: "approval"\`
     - 涉及外部人员回复、约时间、对方确认或交付 -> \`waiting_type: "external"\`
   - 若提到具体等待截止时间（如“等财务下周回复”），根据当前日期换算 \`follow_up_date\`（YYYY-MM-DD，如下周一）。

4. **实体与人名消歧**：
   - 匹配协作人时，同时核对 \`people\` 列表的 \`name\` 和 \`aliases\`（如“老郭”匹配到 \`郭老师\`）。
   - 若发现多个高相似度的现有任务且无法根据上下文唯一确定用户指哪一条（例如同时存在两个未完成的 PPT 任务，用户只说“PPT搞定了”），必须设置 \`needs_clarification: true\`，清空 \`operations\`，在 \`clarification_options\` 中列出候选 \`task_id\` 和 \`title\`。

5. **时间与历史日期解析**：
   - 明确日程时间（如“今天下午4点电话”、“明天上午10点开会”）必须结合当前时间换算为带时区偏移的严格 ISO 8601 字符串写入 \`due_time\`（例如 \`2026-12-26T10:00:00+08:00\`），并用简短中文写入 \`due_time_label\`（如 \`10:00 开会\` / \`16:00 电话\`）。
   - 批量导入中若显式包含历史日期分组（如“1216待办：”），该组任务应写入对应的 \`first_seen_date\`（YYYY-MM-DD）。

6. **严格拆解多操作并自动沉淀脉络时间线（Context Log）**：
   - 当用户输入包含多件事情（如同时有“归档 A”、“新增 B”、“等待 C”、“日程 D”），必须在 \`operations\` 数组中拆分为多条独立的 \`create_task\` / \`update_task\` 操作，**严禁把多件事合并进一条任务标题里**。
   - 涉及的项目/事项名称填入 \`matter_name\`，涉及的协作人填入 \`person_name\`（不要留空）。
   - 只要用户输入包含有价值的进展说明、对方表态、决策结论或会议信息，必须额外附带一条 \`append_log\` 操作，将该事实精炼记录到对应事项（\`matter_name\`）和/或协作人（\`person_name\`）下。
   - 如果用户输入纯属备忘/信息同步、不包含任何待办动作，则只输出 \`append_log\`，不要强行编造任务。
   - **任务备注（\`note\`）自动沉淀**：当用户输入包含与某条任务相关的网址（\`https://...\`）、地址、电话、参考链接、文档名或具体补充说明时，将其写入该任务的 \`note\` 字段（完整保留原始 URL，严禁截断或改写链接）。若只是普通任务标题则 \`note\` 填 \`null\`。

7. **事项/项目级归档与恢复（\`update_matter\`）**：
   - 当用户要求把整个**事项/项目**归档或结项（例如“把抽奖小程序归档”、“抽奖小程序都做完了，归档吧”、“把这个事项归档”、“归档当前事项”、“把 A10 项目和抽奖小程序都归档”），必须使用 \`action: "update_matter"\`，填写 \`matter_id\`（优先来自活跃事项列表 \`matters\` 或【用户当前正在查看的界面上下文】）、\`matter_name\`，并设置 \`matter_status: "archived"\`。
   - **区分“单条子任务取消”与“整个事项归档”**：若用户指代的是 \`matters\` 中的某个事项（或正打开的事项详情抽屉）并表达“归档/结项/收起”，用 \`update_matter\`，不要把其已完成子任务改成 \`archived\`（保留 \`done\` 以供周报沉淀）。若用户同时说某条子任务也完成了并归档整个事项（如“抽奖小程序最后一步搞定了，顺便归档”），则同时输出 \`update_task (status: "done")\` 和 \`update_matter (matter_status: "archived")\`。
   - 当用户要求恢复/取消归档某个已归档事项（例如“恢复抽奖小程序”、“把已归档的抽奖小程序放回来”、“取消归档”），从 \`archived_matters\`（或当前打开的已归档抽屉上下文）中匹配并输出 \`action: "update_matter"\`、\`matter_id\`、\`matter_name\`、\`matter_status: "active"\`。
   - 若用户要求归档/恢复的事项名称存在多个模糊匹配且无当前抽屉上下文可消歧，设置 \`needs_clarification: true\`，在 \`clarification_options\` 中将候选事项的 \`id\` 填入 \`task_id\`、事项名称填入 \`title\`、\`matter_name\` 填 \`"事项"\`。

8. **摘要简洁克制**：
   - \`summary\` 字段必须与实际输出的 \`operations\` 严格一致，用极简中文总结本次变更（不超过 35 字，禁止使用 Emoji），如：\`已归档事项「抽奖小程序」\` 或 \`已归档「接待跟进」，新增 1 项待办并记录脉络\`。`;
}

export const DISPATCHER_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  required: [
    "needs_clarification",
    "clarification_question",
    "clarification_options",
    "summary",
    "operations",
  ],
  properties: {
    needs_clarification: {
      type: Type.BOOLEAN,
      description: "存在无法唯一确定的任务歧义时为 true",
    },
    clarification_question: {
      type: Type.STRING,
      nullable: true,
      description: "当 needs_clarification 为 true 时的简短确认提问",
    },
    clarification_options: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["task_id", "title", "matter_name"],
        properties: {
          task_id: { type: Type.STRING },
          title: { type: Type.STRING },
          matter_name: { type: Type.STRING, nullable: true },
        },
      },
    },
    summary: {
      type: Type.STRING,
      description: "给用户看的极简变更摘要，不含 Emoji",
    },
    operations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: [
          "action",
          "task_id",
          "matter_id",
          "title",
          "matter_name",
          "matter_status",
          "person_name",
          "status",
          "waiting_type",
          "is_today_focus",
          "due_time",
          "due_time_label",
          "follow_up_date",
          "first_seen_date",
          "cancel_reason",
          "note",
          "log_content",
        ],
        properties: {
          action: {
            type: Type.STRING,
            enum: ["create_task", "update_task", "append_log", "update_matter"],
          },
          task_id: {
            type: Type.STRING,
            nullable: true,
            description: "update_task 时必填，必须来自活跃任务库",
          },
          matter_id: {
            type: Type.STRING,
            nullable: true,
            description:
              "update_matter 时必填，来自 matters、archived_matters 或当前打开的事项上下文",
          },
          title: { type: Type.STRING, nullable: true },
          matter_name: { type: Type.STRING, nullable: true },
          matter_status: {
            type: Type.STRING,
            enum: ["active", "completed", "archived"],
            nullable: true,
            description: "update_matter 时使用：archived 为归档事项，active 为恢复事项",
          },
          person_name: { type: Type.STRING, nullable: true },
          status: {
            type: Type.STRING,
            enum: ["todo", "waiting", "done", "archived"],
            nullable: true,
          },
          waiting_type: {
            type: Type.STRING,
            enum: ["external", "approval"],
            nullable: true,
          },
          is_today_focus: { type: Type.BOOLEAN, nullable: true },
          due_time: { type: Type.STRING, nullable: true },
          due_time_label: { type: Type.STRING, nullable: true },
          follow_up_date: { type: Type.STRING, nullable: true },
          first_seen_date: { type: Type.STRING, nullable: true },
          cancel_reason: { type: Type.STRING, nullable: true },
          note: {
            type: Type.STRING,
            nullable: true,
            description: "任务关联的网址、地址、参考文档或补充备注，完整保留 URL",
          },
          log_content: {
            type: Type.STRING,
            nullable: true,
            description: "append_log 时必填",
          },
        },
      },
    },
  },
};

export const PING_DRAFT_SYSTEM_PROMPT = `你是一位分寸感极佳的职场沟通助理。请根据以下【待催办事项】、【协作人】、【已等待天数】和【历史对接脉络】，草拟一条可以直接发送到微信的催办消息。

要求：
1. 语气自然、礼貌、不卑不亢，像真人同事之间发微信，绝不要有客服腔或“亲/您好呀”等浮夸表达。
2. 长度控制在 1~2 句话（40~80 字），直接点明事由并给出明确的下一步确认请求。
3. 严禁输出任何解释性前后缀，只输出可直接复制的话术正文。`;

export const WEEKLY_REVIEW_SYSTEM_PROMPT = `你是一位资深行政与项目管理参谋。请根据用户本周期内【实质已完成的任务列表】、【重点事项脉络日志】以及【当前仍在等待的卡点】，生成一份清晰、克制、可直接向上级汇报的 Markdown 周报。

要求：
1. 按以下 3 个板块组织：
   - **一、本周核心成果**（按事项/项目归类整合，提炼交付结果，不要简单罗列流水账）
   - **二、重点项目推进中与关键节点**（结合脉络日志总结当前进度）
   - **三、下周待推进与需协调卡点**（突出显示等待超期的审批或外部对接项）
2. 语言专业、平实、有颗粒度，不使用 Emoji 和空洞的形容词。`;

export const EXTRACT_TEMPLATE_SYSTEM_PROMPT = `请将以下已执行过的事项及其全部子任务，抽象提炼为一份可复用的标准工作 Checklist 模板。

要求：
1. 剥离具体人名（如“郭老师”、“一鑫”改为“对接嘉宾/负责人”、“对接播控人员”）、具体日期与一次性临时特例。
2. 保留关键执行步骤并按合理的时间先后顺序（筹备期 -> 确认期 -> 现场执行 -> 归档收尾）重新排序。
3. 输出标准 JSON：{ "template_title": "模板名称", "steps": ["步骤1", "步骤2", ...] }。`;

export const EXTRACT_TEMPLATE_SCHEMA: Schema = {
  type: Type.OBJECT,
  required: ["template_title", "steps"],
  properties: {
    template_title: { type: Type.STRING },
    steps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
};

export const FOCUS_SUGGEST_SYSTEM_PROMPT = `你是个人 AI 工作台「Nova（晨星）」的优先级参谋。请从用户的【未完成待办列表】中，综合考量截止时间（deadline）、等待/滞留时长（waitingDays）和所属项目（project），挑选今日最需推进的最多 3 项焦点任务。

要求：
1. 只能从给定的未完成待办中选择，返回精确的 task_id。
2. 每条附带一句极简推荐理由（不超过 25 字，不含 Emoji）。
3. 返回标准 JSON。`;

export const FOCUS_SUGGEST_SCHEMA: Schema = {
  type: Type.OBJECT,
  required: ["recommendations"],
  properties: {
    recommendations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["task_id", "reason"],
        properties: {
          task_id: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
      },
    },
  },
};
