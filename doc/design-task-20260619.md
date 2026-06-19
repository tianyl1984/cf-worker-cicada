# 定时任务功能 设计文档

- 业务：task（定时任务，到点复用通知通道发送消息）
- 日期：2026-06-19
- 状态：已评审，待实施

## 一、背景与目标

项目已有「通知配置」模块（`server/notifyUtil.js` + D1 表 `notify_channel`），可把一条消息推送到多个 HTTP 通道，但消息只能由其它业务**被动触发**，缺少**按时间自动触发**的能力。

本次新增「定时任务」功能：用户在前端创建**多个**定时任务，每个任务用 **cron 表达式**配置触发时间，到点后**复用现有通知通道**把任务携带的 `title`/`content` 推送出去。

设计依据确认的两项选择：**任务动作 = 发送通知（复用通知通道）** + **调度格式 = cron 表达式**。

### 调度模型（核心：不漏过期任务）

Cloudflare Workers 的 cron 触发器是**静态配置**（写死在 `wrangler.jsonc`），无法在运行时为每个任务动态注册。因此：

- 配置**一个每 10 分钟触发的 cron**（`*/10 * * * *`，无需精准到分钟）。
- 每个任务持久化一个 `next_run_at`（下次应执行时间）。`scheduled` 处理器每次触发只筛选 **`enabled=1 且 next_run_at <= 当前时间`** 的任务执行。
- 这样即便触发器是 10 分钟粗粒度、或某次触发被跳过，**任何已过期未执行的任务都会在下一次触发被补跑**，不会漏掉。
- 执行后立即把 `next_run_at` 重算为「**严格晚于当前时间**的下一个 cron 命中时刻」，跳过已逾期点，避免同一周期重复触发；若过期了多个周期，只补跑一次。

### 时区

cron 表达式与所有时间字段（`next_run_at`/`last_run_at`/`created_at`/`updated_at`）一律按**东 8 区（UTC+8，北京时间）**处理。Cloudflare Worker 运行在 UTC，需在 `server/util.js` 中提供北京时间换算（见 3.1），cron 字段匹配与下次时间计算都基于北京墙钟。例如 `0 9 * * *` = 每天北京时间 09:00（= UTC 01:00）。

## 二、数据存储：D1 数据库

复用已有的 D1 绑定 `env.DB`（`database_name: cicada`），新增一张任务表，沿用 `sql/notify.sql` 的列风格（INTEGER 自增主键、`enabled` 0/1、`sort`、文本时间列、独立 `sql/` 目录、不走 wrangler migrations）。

### 2.1 表结构 —— 新增 `sql/scheduled_task.sql`

```sql
CREATE TABLE IF NOT EXISTS scheduled_task (
    id           INTEGER PRIMARY KEY AUTOINCREMENT, -- 自增主键
    name         TEXT    NOT NULL,               -- 任务名称（必填）
    remark       TEXT    NOT NULL DEFAULT '',     -- 备注/说明
    enabled      INTEGER NOT NULL DEFAULT 1,      -- 是否启用 0/1
    cron         TEXT    NOT NULL,               -- 5 段 cron 表达式 "分 时 日 月 周"（东8区）
    title        TEXT    NOT NULL DEFAULT '',     -- 通知标题 -> payload.title
    content      TEXT    NOT NULL DEFAULT '',     -- 通知内容 -> payload.content
    channel_ids  TEXT    NOT NULL DEFAULT '',     -- 目标通道 id，逗号分隔；空=所有已启用通道
    next_run_at  TEXT    NOT NULL DEFAULT '',     -- 下次应执行时间（东8区）；调度按它筛选，空=立即到期
    last_run_at  TEXT    NOT NULL DEFAULT '',     -- 上次执行时间（东8区）
    last_status  TEXT    NOT NULL DEFAULT '',     -- 上次执行结果摘要（成功/失败概要）
    sort         INTEGER NOT NULL DEFAULT 0,      -- 列表排序，取数组下标
    created_at   TEXT    NOT NULL DEFAULT '',     -- 创建时间（东8区）
    updated_at   TEXT    NOT NULL DEFAULT ''      -- 更新时间（东8区）
);

-- 调度筛选 WHERE enabled=1 AND (next_run_at='' OR next_run_at<=?) 走此索引
CREATE INDEX IF NOT EXISTS idx_scheduled_task_due ON scheduled_task(enabled, next_run_at);
```

- `channel_ids` 为空 → 推送到所有启用通道；非空 → 仅推送到列出的通道（按 id 过滤）。
- `next_run_at`/`last_run_at` 为定宽零填充字符串 `YYYY-MM-DD HH:mm:ss`，可直接用字典序比较实现 `<=` 时间筛选。

### 2.2 列 ↔ task 对象映射（`taskUtil.rowToTask` / 写库时反向）

| DB 列 (snake)        | 前端字段 (camel) | 类型转换                                  |
| -------------------- | ---------------- | ----------------------------------------- |
| `enabled`            | `enabled`        | 0/1 ↔ boolean                            |
| `channel_ids`        | `channelIds`     | 逗号分隔字符串 ↔ 数组 `[1,2]`            |
| `next_run_at`        | `nextRunAt`      | 原样字符串（只读展示）                    |
| `last_run_at`        | `lastRunAt`      | 原样字符串（只读展示）                    |
| `last_status`        | `lastStatus`     | 原样字符串（只读展示）                    |
| 其余 `id/name/remark/cron/title/content/sort` | 同名 camel | 原样（`id` 整数；新增任务前端不带 `id`，由 DB 自增分配） |
| `created_at`/`updated_at` | 不下发 / 只读 | 写库时由后端用东8区时间设置 |

## 三、后端改动

### 3.1 修改 `server/util.js` —— 新增东8区时间工具

新增并导出：

- `formatBjTime(epochMs)` → 把 epoch 毫秒转成北京墙钟字符串 `YYYY-MM-DD HH:mm:ss`。实现：`new Date(epochMs + 8*3600*1000)` 后用 `getUTC*` 读字段 + 零填充。
- `nowBjTime()` → `formatBjTime(Date.now())`。

`taskUtil` 写入的 `created_at/updated_at/next_run_at/last_run_at` 以及 payload 的 `time` 一律用这两个函数，统一东8区。（既有 `getCurTime` 保持不变，供 notify 等沿用。）

### 3.2 新增 `server/taskUtil.js`（领域逻辑，仿 `notifyUtil.js` 风格）

**CRUD / 持久化：**

- `rowToTask(row)` — 按 2.2 把 D1 行转 camelCase 对象（`enabled` 转 boolean，`channel_ids` 拆成数字数组）。
- `listTasks(env)` — `env.DB.prepare('SELECT * FROM scheduled_task ORDER BY sort, id').all()`，逐行 `rowToTask`。
- `checkTasks(tasks)` — 校验数组；每项 `name` 必填、`cron` 必填且 `parseCron` 不抛错，否则 `throw new Error('格式错误:...')`。
- `saveTasks(env, tasks)` — **差量 upsert + 删除缺失 + 单事务**，逐字段复刻 `notifyUtil.saveChannels`（保留传入 id、`DELETE ... WHERE id NOT IN (...)`、带 id `ON CONFLICT(id) DO UPDATE`、不带 id `INSERT` 自增，`sort` 取下标，`env.DB.batch([...])`）。要点：
  - upsert 时**不覆盖** `last_run_at`/`last_status`（编辑保存不应清空执行历史 → update 子句省略这两列）。
  - 保存时**重算 `next_run_at = nextCronTime(task.cron, Date.now())`**，确保新建 / 改了 cron 的任务立刻有正确的下次执行时间。
  - `channel_ids` 写库时由数组 `join(',')`；`updated_at` 用 `util.nowBjTime()`（新行同时写 `created_at`）。
- `deleteTask(env, id)` — `DELETE FROM scheduled_task WHERE id = ?`。

**cron 匹配器（东8区，本模块自带，无三方依赖）：**

- `bjFields(epochMs)` — `new Date(epochMs + 8*3600*1000)` 后用 `getUTC*` 取北京墙钟字段：年 / 月(1-12) / 日(1-31) / 时(0-23) / 分(0-59) / 周(0-6，0=周日)。
- `parseCron(expr)` — 拆 5 段「分 时 日 月 周」。每段支持 `*`、`*/n`、`a-b`、`a,b` 及其组合，展开成允许值 Set；段数不对或越界即抛错。
- `matchCron(parsed, epochMs)` — 用 `bjFields` 比对各 Set。日(dom)与周(dow)采用标准 Vixie-cron 语义：两者都被限定（非 `*`）时取**或**关系，否则取**与**关系。
- `nextCronTime(cron, fromEpochMs)` — 返回**严格晚于** `fromEpochMs` 的下一个 cron 命中时刻的北京时间字符串。实现：从 `fromEpochMs` 的下一分钟起按分钟步进调用 `matchCron`，命中即 `formatBjTime` 返回；最多搜索约 366 天（防 `0 0 31 2 *` 之类不可达表达式死循环），超限返回空串。

**调度入口：**

- `runDueTasks(env, scheduledTimeMs)`：
  1. `nowStr = util.formatBjTime(scheduledTimeMs)`。
  2. 查询到期任务：`SELECT * FROM scheduled_task WHERE enabled=1 AND (next_run_at='' OR next_run_at<=?)`（绑定 `nowStr`）。`next_run_at=''` 视为到期，立即补算执行。
  3. 逐个执行（单任务 try/catch，互不影响）：
     - payload：`{ title, content, time: nowStr }`，调 `notifyUtil.notify(env, payload, channelIds)`（见 3.3）。
     - 重算 `nextRunAt = nextCronTime(task.cron, scheduledTimeMs)`。
     - `UPDATE scheduled_task SET next_run_at=?, last_run_at=?, last_status=? WHERE id=?`，`last_status` 形如 `成功 2/3 通道`。
  4. 单条 cron 解析失败时把错误记入 `last_status`，并把 `next_run_at` 推到远期（或保持原值），避免每次触发都重试坏任务。
- 默认导出上述函数。

### 3.3 修改 `server/notifyUtil.js` —— `notify` 增加可选通道过滤

把 `notify(env, payload)` 扩展为 `notify(env, payload, channelIds)`：当 `channelIds`（数组）非空时，仅对 `channelIds.includes(channel.id)` 的启用通道发送；为空 / 未传时保持现有「所有启用通道」行为。**向后兼容**，不影响现有调用。

### 3.4 修改 `server/index.js` —— 新增 `scheduled` 处理器

在 `export default {}` 中与 `fetch` 并列新增（`ctx.waitUntil` 保证异步完成，并 catch 防止抛出），顶部 `import taskUtil from './taskUtil.js'`：

```js
async scheduled(event, env, ctx) {
    ctx.waitUntil(
        taskUtil.runDueTasks(env, event.scheduledTime)
            .catch(err => console.error('scheduled error:', err))
    );
},
```

### 3.5 修改 `server/service.js` —— 新增 4 个 RPC 方法

```js
async getScheduledTasks(body, env) { return { tasks: await taskUtil.listTasks(env) }; },
async saveScheduledTasks(body, env) { taskUtil.checkTasks(body.tasks); await taskUtil.saveTasks(env, body.tasks); return { ok: true }; },
async deleteScheduledTask(body, env) { await taskUtil.deleteTask(env, body.id); return { ok: true }; },
// 立即执行/测试：不写 error 字段，避免触发前端错误协议
async runScheduledTaskNow(body, env) {
    const payload = { title: body.title, content: body.content, time: util.nowBjTime() };
    return { results: await notifyUtil.notify(env, payload, body.channelIds || []) };
},
```

文件顶部 `import taskUtil from './taskUtil.js'`。

### 3.6 修改 `wrangler.jsonc` —— 新增 cron 触发器

在 `d1_databases` 后新增（注意补逗号）。每 10 分钟一次即可，靠 `next_run_at <= now` 保证不漏：

```jsonc
"triggers": {
    "crons": ["*/10 * * * *"]
}
```

## 四、前端改动

### 4.1 修改 `src/api/index.js`

新增并导出（沿用 `_doFetch` 模式）：

```js
async function getScheduledTasks() { return await _doFetch('/api/getScheduledTasks', {}, false); }
async function saveScheduledTasks(tasks) { return await _doFetch('/api/saveScheduledTasks', { tasks }); }
async function deleteScheduledTask(id) { return await _doFetch('/api/deleteScheduledTask', { id }); }
async function runScheduledTaskNow(task) { return await _doFetch('/api/runScheduledTaskNow', task); }
```

### 4.2 新增 `src/views/ScheduledTaskView.vue`（仿 `NotifyConfigView.vue`）

- `onMounted` 并行调 `getScheduledTasks()` + `getNotifyConfig()`（后者用于渲染通道多选）。
- 「添加任务」push 一个空任务（默认 `enabled=true`、`cron='0 9 * * *'`、`channelIds=[]`）。
- 每个任务一张 `.card`，字段：`name`、`cron`（提示「东8区/北京时间」，示例 `0 9 * * *` = 每天 9:00）、`enabled`、`title`、`content`、`channelIds`（用通道列表渲染 checkbox 多选；不选=全部启用通道）。
- 只读展示 `nextRunAt`（下次执行）/ `lastRunAt` / `lastStatus`。
- 按钮：`立即执行`（`runScheduledTaskNow`，alert 展示结果）/`删除`（`useConfirm` 二次确认，有 id 才调 `deleteScheduledTask`）/`保存`（`saveScheduledTasks(tasks.value)` 后刷新）。
- 顶部「返回」+「添加任务」，空态文案，复用 `main.css` 既有类（`.container .card .form-row .form-col .form-label .form-input .btn ...`）。UI 文案中文、4 空格缩进。

### 4.3 修改 `src/router/index.js`

新增路由 `{ path: '/scheduled-task', name: 'scheduledTask', component: () => import('../views/ScheduledTaskView.vue') }`。

### 4.4 修改 `src/views/HomeView.vue`

在「通知配置」按钮旁加 `<RouterLink to="/scheduled-task" class="btn btn-primary">定时任务</RouterLink>` 入口。

## 五、关键文件清单

- 新增：`sql/scheduled_task.sql`、`server/taskUtil.js`、`src/views/ScheduledTaskView.vue`
- 修改：`server/util.js`、`server/notifyUtil.js`、`server/index.js`、`server/service.js`、`wrangler.jsonc`、`src/api/index.js`、`src/router/index.js`、`src/views/HomeView.vue`

## 六、前置准备（D1）

复用既有 `cicada` 库，导入新表 SQL：

```sh
wrangler d1 execute cicada --local --file=sql/scheduled_task.sql   # 本地
wrangler d1 execute cicada --remote --file=sql/scheduled_task.sql  # 远程
```

## 七、验证方式

1. **建表**：执行本地库导入。
2. **cron 单测**（本地临时 node 脚本）：
   - `matchCron`：`*/10 * * * *`、`0 9 * * 1-5`、`30 8,20 * * *` 按**东8区**命中正确（北京 9:00 == UTC 1:00）。
   - `nextCronTime`：返回值严格晚于入参且字段命中；不可达表达式 `0 0 31 2 *` 在搜索上限内返回空串、不死循环。
3. **本地联调**：`bun run dev`（绕过鉴权）→ 进 `/scheduled-task`，新建任务保存 → 刷新确认持久化、`next_run_at` 已按东8区填好 → 「立即执行」观察通知通道收到（先在 `/notify` 配一个可用通道，如 webhook.site）。
4. **调度触发**：`bun run preview`（`wrangler dev`）下 `curl "http://localhost:8787/__scheduled?cron=*/10+*+*+*+*"` 触发：到期任务执行、`last_run_at/last_status/next_run_at` 更新；把某任务 `next_run_at` 手动改成过去时间再触发，确认被**补跑**（验证不漏过期任务）；再次触发确认 `next_run_at` 已推到未来、不重复执行。
5. **部署**：`bun run deploy`，在 Cloudflare 控制台确认 Trigger 已注册，观察执行日志（`observability` 已开启）。
