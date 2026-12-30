# Nova · 晨星（Personal AI Workspace）品牌换标与 L1/L2/L3 星图徽章规范

## 1. 品牌定位与视觉体系
- **品牌全称**：`Nova · 晨星`（英文副标：`Personal AI Workspace`）
- **视觉底座（100% 延续，严禁破坏）**：暖象牙白手账画布 `#FAF6F0`、100% 纯白浮雕卡片 `#FFFFFF`（18px 圆角、弥散阴影、无彩色底纹）、6 色微光露珠小圆点、深焙炭棕 `#3A322C` 导航激活胶囊、炭墨黑 `#1F1C18` 主字色。
- **品牌流光 4 主色（与主标色谱同源）**：
  - 晨曦金 `#E5A24B`（暖光起点 / L1 徽章）
  - 珊瑚玫瑰 `#F27A66` / 暖陶红 `#D46A43`（焦点强调 / 预警）
  - 晴空青 `#5EC8F2` / 清透蓝 `#3B9EFF`（极速档点缀 / L2 徽章）
  - 鸢尾紫 `#8B7CF6` / 暮光紫 `#9B7CF8`（深度档点缀 / L3 徽章）
  - 鼠尾草绿 `#6B7C6E`（完成闭环状态保留）
- **字体**：品牌字标 `Nova · 晨星` 与晨间问候沿用高对比度衬线体（`Playfair Display` + `Noto Serif SC`），正文使用无衬线体，数字保持 `tabular-nums`。

## 2. 标志分级与多端资产映射
| 资产路径 | 用途 | 规格说明 |
| :--- | :--- | :--- |
| `public/icons/nova-logo.png` | 顶栏左上角 Logo、`/login` 登录页主标 | 512×512 透明底（已精裁留白） |
| `public/icons/nova-lockup.png` | 分享图 / 启动页竖版字标组合 | 512×512 透明底 |
| `src/app/icon.svg` + `public/favicon.ico` + `public/icons/favicon-{32,64}.png` | 浏览器标签页 Favicon | 精简四角晨星+双轨微光子标（16px 清晰不糊） |
| `public/icons/icon-192.png` / `icon-512.png` / `apple-touch-icon.png` | PWA 手机主屏幕图标（默认浅色版） | 暖象牙白 `#FAF6F0` 底 + 居中流光 N-晨星 |
| `public/icons/app-icon-dark-512.png` / `app-icon-dark-1024.png` | 暗色 PWA / 官网展示用图标 | 黑曜石 `#1F1C18` 底 + 柔光晨星 |
| `desktop/macos/icons/NovaAppIcon-dark.icns` / `NovaAppIcon-light.icns` | macOS 桌面壳应用图标（默认推荐 Dark 黑曜石版） | 原生 Apple `.icns`（内置 128/256/512/1024 规范圆角矩） |

## 3. 技能底座（L1 / L2 / L3）星图徽章识别体系
通过已提供的 `src/components/skills/SkillLayerBadge.tsx` 与 `public/icons/skills/l{1,2,3}-star-badge.svg` 接入通用技能层（**严格由 `skill.yaml` 的 `executor_layer` 或体检层字段驱动，不引入任何硬编码业务技能**）：
- **L1（`l1-star-badge.svg`）**：暖金→珊瑚 12 芒星晶徽章 + 文档线标 + `L1` —— 本地文档/表格确定性引擎；
- **L2（`l2-star-badge.svg`）**：晴空青→清透蓝 12 芒星晶徽章 + 浏览器线标 + `L2` —— 浏览器持久化自动化引擎；
- **L3（`l3-star-badge.svg`）**：鸢尾紫→暮光紫 12 芒星晶徽章 + 显示器线标 + `L3` —— 原生桌面 GUI 智能操控引擎。

### 接入位置（仅 3 处，极度克制）
1. **右侧毛玻璃「技能抽屉（`SkillDrawer.tsx`）」**：技能卡片左侧图标位使用 `<SkillLayerBadge layer={skill.executor_layer} variant="icon" size="md" />`，运行抬头用 `variant="pill" size="sm"` 清晰标明当前执行层级。
2. **「底座能力体检台（`FoundationDiagnosticsPanel.tsx`）」**：L1 / L2 / L3 三行分层体检卡片左侧分别展示对应 `L1 / L2 / L3` 星图徽章，取代单调的纯文字标签。
3. **「技能手札 / 技能中心列表」**：每个授权技能条目统一按 `executor_layer` 渲染对应星图徽章，体现“点亮职业星图”的统一品牌视觉。

## 4. 绝对禁区（Hard Locks — 严禁修改）
1. **底部黑曜石灵动岛（`DynamicIsland.tsx`）一像素都不动**：严禁修改底部灵动岛外观、左侧「多彩流光呼吸 AI 光球」、7 态弹簧形变、右侧独立圆形语音副岛磁吸融合、展开态单行 3 胶囊快捷区、FIFO 连续输入队列、10 秒圆环撤销、文件拖放暖琥珀态与一秒消歧态。
2. **纯白卡片与微光露珠圆点不动**：严禁给任何卡片加彩色背景底纹，保持 100% `#FFFFFF` 纯白大卡与 6 色微光圆点。
3. **萌宠 V2 美术与机制不动**：保留 3 只透明底 PNG 精灵图与只奖不罚机制（仅允许把面向用户的“晨光零食”文案温和统一为“晨星零食”）。
4. **底层表名、API 路由、环境变量与本地目录路径不动**：严禁改动任何 Supabase 表名/RLS、`/api/*` 路由、`.env.local` 环境变量键名、`DAWN_BRIDGE_TOKEN`、`~/.dawn/` 目录名或 `desktop/macos/RelayApp.swift` 内部桥接协议名，确保零破坏、零数据迁移风险。
