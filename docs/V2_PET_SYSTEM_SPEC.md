# Dawn（晨光手账）萌宠系统 V2：养成与 AI 灵魂版 完整设计规范

## 1. 设计目标与四大铁律

V1 建立了“无边框、无标题、破框踩边自由漫游”的桌面萌宠骨架；**V2 的核心目标是给团子注入跨端持久化养成记忆、差异化多伙伴性格，以及读懂真实工作起伏的 AI 灵魂**，同时全面升级为高精度透明底插画贴图，彻底杜绝纯代码 SVG 绘图的简陋感。

### 四大核心铁律
1. **桌面画布绝对克制**：首页延续 Dawn「晨光手账」暖象牙白（`#FAF6F0`）与纯白浮雕大卡片（`#FFFFFF`）的呼吸感，萌宠区无容器、无边框、无标题，漫游层强制 `pointer-events-none`（仅宠物本体、气泡与浮层可交互）。
2. **只奖不罚 + 慢慢攒的期待感**：绝不设计饥饿值、生病、离家出走或断签清零惩罚；同时**不设一键全员解锁按钮**，让每次任务勾选都为领养下一只小伙伴积累真实的期待感。
3. **Token 极度克制**：沿用 `.env.local` 现有双模型配置——`GEMINI_HELIUM_MODEL` 负责每日分时段动态台词（强缓存，每天最多 2~3 次超短请求）；`GEMINI_NEON_MODEL` 负责每周一篇宠物第一人称秘密日记（按 ISO 周去重）。
4. **端侧边界清晰**：本次 V2 仅针对桌面端（`>= 768px`）体验开发，**手机端现有展示与布局保持原样**，留待后续手机专项升级统筹设计。

---

## 2. 美术资产与物理渲染规范（彻底取代手写 SVG）

全部 3 只伙伴均已提供 **512×512 高清真透明底 RGBA PNG**（已清理杂边并按卡片上沿基准线统一对齐），存放于 `public/pets/<pet-dir>/`：

| 伙伴 ID | 资源目录 | 默认昵称 | 领养条件 | 包含状态图 |
| :--- | :--- | :--- | :--- | :--- |
| `shiba_mochi` | `/pets/shiba-mochi/` | 柴团子（晨光柴犬） | 初始解锁（免费） | `idle.png`, `snoozing.png`, `celebrating.png`, `listening.png` |
| `orange_cat_mochi` | `/pets/orange-cat-mochi/` | 橘团子（焦糖橘猫） | **12 颗晨光零食** | `idle.png`, `snoozing.png`, `celebrating.png`, `listening.png` |
| `capybara_mochi` | `/pets/capybara-mochi/` | 卡皮团子（温泉水豚） | **28 颗晨光零食** | `idle.png`, `snoozing.png`, `celebrating.png`, `listening.png` |

### 视觉上屏与踩边参数
- **渲染尺寸**：桌面端外框 `104px × 104px`（`object-contain`，禁用原生拖拽 `draggable={false}` 与 `select-none`）。
- **晨光外光晕**：使用贴合轮廓的 CSS `drop-shadow`：
  `filter: drop-shadow(0 0 14px rgba(244, 184, 114, 0.36)) drop-shadow(0 6px 8px rgba(140, 90, 60, 0.14))`
- **真实破框踩边**：底部向下微沉约 `10px ~ 14px` 压住下方纯白卡片上沿（`listening.png` 专门绘制了前爪探出悬垂的姿势，叠压卡片边缘立体感极佳），脚下贴着卡片上沿渲染一条柔和椭圆暖棕接触投影（`bg-[#8C5A3C]/15 blur-[4px]`）。
- **气泡锚定**：紧贴团子右上方约 `10px` 处（靠右边缘自动翻到左上方），暖白半透明毛玻璃（`bg-[#FFFDF9]/90 backdrop-blur-md border border-[#EFE6DC]`），带淡金色星芒 `✦` 与指向团子头部的底部小尖角。

---

## 3. 三位伙伴的差异化性格与 Framer Motion 物理参数

在 `src/components/pet/PetRegistry.ts` 中为每只伙伴配置独立物理节奏与人设：

### ① 柴团子（`shiba_mochi` · 元气忠犬型）
- **性格**：热情捧场、仪式感拉满、打气小能手。
- **物理参数**：呼吸周期 `3.2s`；漫游速度中快（步频轻快、爱在两张大白卡上沿巡逻）；庆祝跳跃高度 `-22px`；自动打盹倾向低。
- **摸头彩蛋**：连续点击 5 次开心翻滚/欢呼并冒出多颗暖陶红小爱心。

### ② 橘团子（`orange_cat_mochi` · 傲娇慢热型）
- **性格**：嘴硬心软、自带猫系松弛幽默与轻轻吐槽（但关键时刻很护着主人）。
- **物理参数**：呼吸周期 `3.6s`；漫游极随性（走几步就停下歇着、待机时更容易切入 `snoozing` 打盹）；庆祝跳跃高度 `-18px`。
- **摸头彩蛋**：连点超过 3 次触发傲娇猫系台词（如“好了好了，毛都要撸秃了…不过看在你这么努力的份上准你再摸一下”），但依然偷偷冒出小爱心。

### ③ 卡皮团子（`capybara_mochi` · 佛系降温型）
- **性格**：情绪极其稳定、高压忙碌日救星、慢哲学大师（头顶永远稳稳顶着一颗温泉小橘子）。
- **物理参数**：呼吸周期 `4.4s`（舒缓放松）；漫游速度最慢（慢悠悠小步挪动）；庆祝跳跃高度 `-14px`（切换为头顶小橘子弹浮在半空的 `celebrating.png`）；被鼠标拎起时保持柔和拉伸的淡定反差萌。
- **摸头彩蛋**：连点触发佛系金句（如“稳住，头顶的小橘子还没掉，天塌不下来”）。

---

## 4. 「晨光零食」经济系统与成长节奏

### 零食获取规则（自动与现有任务闭环联动）
- 完成普通 `todo` 任务：**`+1 颗晨光零食`**（常规跳跃吃饼干庆祝）。
- 完成等待超过 3 天的 `waiting` 事项，或滞留超过 3 天的旧账任务：**`+3 颗豪华零食`**（金色星尘大庆祝 + 气泡提示 `+3 颗豪华零食`）。
- 完结一整个 `Matter`（事项）：**`+5 颗晨光零食`**（盛大庆祝反馈）。
- **陪伴天数**：`GET /api/pet/state` 时比对 `last_active_date` 与当前日期（按 `Asia/Shanghai`），若跨天则 `companion_days + 1` 并更新日期；断签绝不清零。

### 零食消耗规则（全部藏于毛玻璃「小窝浮层」）
- **伙伴领养**：
  - 橘团子：`12 颗零食`
  - 卡皮团子：`28 颗零食`
  - 未解锁伙伴展示柔和磨砂剪影 + 实时进度条（例：`还差 4 颗零食即可领养橘团子`），余额达标后高亮暖陶红「领养回家」按钮。
- **轻装扮衣柜**（按宠物独立记录佩戴状态）：
  - 免费基础款：`无 (none)`、`头顶小发芽 (sprout)`、`迷你小墨镜 (sunglasses)`、`暖红小围巾 (scarf)`
  - 零食兑换款：`迷你手冲咖啡杯 (coffee, 6 颗)`、`晚安星星睡帽 (nightcap, 8 颗)`、`打工人红领结 (bowtie, 10 颗)`
  - *(注：装饰品以轻量 SVG 叠层呈现，在 `snoozing` 态自动隐藏避免错位；水豚佩戴头顶饰品时坐标略微上移或侧偏，避免压住小橘子。)*

---

## 5. 桌面端「毛玻璃小窝浮层」（3-Tab 结构）

双击或右键点击团子，在其身旁轻盈弹出约 `320px` 宽的暖白半透明毛玻璃 Popover（`bg-[#FFFDF9]/94 backdrop-blur-xl border border-[#EFE6DC] shadow-[0_14px_40px_rgba(58,50,44,0.12)] rounded-2xl`）：

1. **Tab 1 · 小窝**：
   - 当前出场伙伴头像 + **可内联点击修改的自定义昵称**（保存调用 `PATCH /api/pet/state`）。
   - 陪伴徽章：`并肩第 X 天` · `✦ 当前余额 Y 颗零食`。
   - 温柔今日微统计（替代原冷冰冰的今日闭环）：`今日已陪你搞定 A 件事 · 收获 B 颗零食`。
   - 专注勿扰开关：`让它去打盹`（开启后立即进入 `snoozing` 并在右侧角落完全静止，持久化至 `pet_state.snooze_mode`）。
2. **Tab 2 · 伙伴与衣柜**：
   - 上半区「伙伴领养站」：3 位伙伴状态卡片（当前出场 / 一键切换 / 磨砂剪影+进度条+领养按钮）。
   - 下半区「轻装扮衣柜」：展示免费款与零食兑换款小饰品，点击即可解锁或佩戴/卸下。
3. **Tab 3 · 秘密日记**：
   - 顶部操作栏：显示当前周次（如 `2026年第52周`）；若本周尚未生成，提供温润按钮「翻看本周秘密日记」（点击调用 `POST /api/pet/diary` 并带轻柔撰写加载态）；若本周已生成，显示“本周手账已归档”。
   - 列表区：按时间倒序展示手账便签卡片（日期区间、心情标签、执笔宠物头像与昵称、标题与 80~120 字暖心日记正文）。

---

## 6. 后端 API 契约与双模型 AI Prompt 规范

### 6.1 `GET / PATCH /api/pet/state`
- **`GET`**：读取 `pet_state`（`singleton_key = 'default'`，不存在则自动插入）；若 `last_active_date < 今日`，自动原子更新 `companion_days = companion_days + 1, last_active_date = 今日`。
- **`PATCH`**：统一接受 `{ action, payload }` 动作：
  - `award_snacks`: `{ amount: number, reason?: string }` → 原子累加 `snacks_balance` 与 `total_snacks_earned`。
  - `unlock_pet`: `{ pet_id: string }` → 服务端校验价格表（`orange_cat_mochi: 12`, `capybara_mochi: 28`）与余额，防止重复扣费或透支，扣减余额并将 `pet_id` 加入 `unlocked_pets` 且可自动设为 `active_pet_id`。
  - `switch_pet`: `{ pet_id: string }` → 校验已在 `unlocked_pets` 后切换 `active_pet_id`。
  - `rename_pet`: `{ pet_id: string, name: string }` → 更新 `pet_names[pet_id]`（长度限制 1~12 字）。
  - `unlock_accessory`: `{ accessory_id: string }` → 校验价格表（`coffee: 6`, `nightcap: 8`, `bowtie: 10`）与余额，扣费后加入 `unlocked_accessories`。
  - `equip_accessory`: `{ pet_id: string, accessory_id: string }` → 校验已解锁后更新 `equipped_accessories[pet_id]`。
  - `toggle_snooze`: `{ snooze_mode: boolean }` → 更新勿扰打盹状态。

### 6.2 `POST /api/pet/greeting`（走 `GEMINI_HELIUM_MODEL`）
- **入参**：`{ slot: 'morning' | 'afternoon' | 'evening', force?: boolean }`
- **缓存命中**：计算今日日期 `YYYY-MM-DD`（`Asia/Shanghai`），若 `pet_state.cached_greeting` 存在且 `date === today && slot === req.slot && pet_id === active_pet_id` 且非 `force`，**直接返回缓存，零 Token 消耗**。
- **上下文装配**：仅提取极简工作摘要（今日带 `due_time` 日程数及最近一场名称、等待最久的 `waiting` 事项名称与天数、昨日完成任务数、当前待办总数）。
- **System Prompt 参考**：
  > 你现在是住在用户个人工作台「Dawn（晨光）」右上角卡片边缘的桌面萌宠「{pet_name}」。性格人设：{personality_prompt}。
  > 请结合当前时段（{slot}）与用户真实工作摘要，说一句 15~28 字的中文轻问候。
  > 要求：自然贴合你的宠物人设，巧妙点出 1 个具体工作线索（如某场日程、等待最久的事项或昨天的战果），不要机械报流水账，不要说教，不要加引号或多余前后缀，直接输出那一句话。
- **优雅降级**：若 API 超时或失败，立即回退到本地人设规则台词库（不报错弹窗打扰用户）。

### 6.3 `GET / POST /api/pet/diary`（走 `GEMINI_NEON_MODEL`）
- **`GET`**：按 `created_at desc` 返回 `pet_memories` 全部历史日记，并附带 `current_period_key` 与 `has_current_week_diary: boolean`。
- **`POST`**：
  - 计算当前 ISO 周次 `period_key`（如 `2026-W52`）及周起止中文区间 `period_label`。
  - 若 `pet_memories` 已存在该 `period_key`，直接返回既有记录（严格保证**每周一篇**）。
  - 查询本周内 `status = 'done'` 的任务（`completed_at` 落在本周）与本周关键 `context_logs`（**严格排除 `status = 'archived'` 的取消项**）。若本周尚无完成记录，则温和写一篇“清闲休整周”的陪伴日记。
  - 调用 `GEMINI_NEON_MODEL`（强制 JSON 输出 `{ "title": "...", "mood_tag": "...", "content": "..." }`）：
    > 你是陪伴主人工作一整周的桌面萌宠「{pet_name}」，性格人设：{personality_prompt}。
    > 请以你的第一人称视角，结合主人本周实质完成的事项与脉络记录，写一篇 80~120 字的晨光手账风「每周秘密日记」。
    > 要求：自然提到 1~3 个真实推进的事项细节，融入你在卡片边缘观察主人忙碌/打盹/领零食的小视角；文风温暖、有画面感、克制不鸡汤，严禁编造不存在的任务。
  - 写入 `pet_memories` 并返回新日记。
