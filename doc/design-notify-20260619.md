# 通用 HTTP 通知配置模块 设计文档

- 业务：notify（通用 HTTP 通知配置）
- 日期：2026-06-19
- 状态：已评审，待实施

## 一、背景与目标

当前项目（Vue3 SPA + 单 Cloudflare Worker）尚无通知能力。需要新增一个**尽量通用**的通知配置模块：用户可在前端配置多个通知通道，每个通道本质是一个可定制的 HTTP 请求（方法 / URL / 请求头 / body 模板）。借助占位符模板（`{{title}}`、`{{content}}` 等），同一套机制即可适配 Bark、钉钉、飞书、企业微信、Server酱、自定义 webhook 等绝大多数场景。

模块同时对外导出一个 `notify(env, payload)` 通用函数，供 `server/service.js` 中其它业务在事件发生时直接调用发通知，并在配置页提供「测试发送」按钮。

设计依据确认的三项选择：**多通道列表** + **占位符模板** + **配置页测试 + 通用发送函数**。

## 二、数据存储：D1 数据库

配置存入 **Cloudflare D1**（SQLite），不使用 KV。需新增 D1 绑定与一张通道表。

### 2.1 wrangler.jsonc 新增绑定

在 `kv_namespaces` 之后追加（`database_id` 取自手动创建的远程库）：

```jsonc
"d1_databases": [
    {
        "binding": "DB",
        "database_name": "cicada",
        "database_id": "<远程库手动创建后填入>"
    }
]
```

### 2.2 表结构 —— 新增 `sql/notify.sql`

独立 `sql/` 目录存放建表语句，**不使用 wrangler migrations 机制**；本地用命令导入，远程手动执行。

```sql
CREATE TABLE IF NOT EXISTS notify_channel (
    id            INTEGER PRIMARY KEY AUTOINCREMENT, -- 自增主键
    name          TEXT    NOT NULL,               -- 通道名称（必填）
    remark        TEXT    NOT NULL DEFAULT '',    -- 备注/说明
    enabled       INTEGER NOT NULL DEFAULT 1,     -- 是否启用 0/1
    method        TEXT    NOT NULL DEFAULT 'POST',-- HTTP 方法 GET|POST|PUT|PATCH|DELETE
    url           TEXT    NOT NULL,               -- 请求地址，支持占位符（必填）
    query_params  TEXT    NOT NULL DEFAULT '[]',  -- JSON [{key,value}]，发送时拼到 URL（值支持占位符+encode）
    headers       TEXT    NOT NULL DEFAULT '[]',  -- JSON [{key,value}]，值支持占位符
    content_type  TEXT    NOT NULL DEFAULT 'application/json', -- 非 GET 时写入 Content-Type 头
    body_template TEXT    NOT NULL DEFAULT '',    -- 请求体模板，支持占位符
    success_codes TEXT    NOT NULL DEFAULT '',    -- 期望成功状态码，逗号分隔，如 "200,204"；空=默认 2xx
    timeout_ms    INTEGER NOT NULL DEFAULT 10000, -- 请求超时（毫秒），AbortSignal.timeout
    sort          INTEGER NOT NULL DEFAULT 0,     -- 列表排序，取数组下标
    created_at    TEXT    NOT NULL DEFAULT '',    -- 创建时间 util.getCurTime()
    updated_at    TEXT    NOT NULL DEFAULT ''     -- 更新时间 util.getCurTime()
);

CREATE INDEX IF NOT EXISTS idx_notify_channel_enabled ON notify_channel(enabled);
```

### 2.3 列 ↔ channel 对象映射（`notifyUtil.rowToChannel` / 写库时反向）

| DB 列 (snake)                         | 前端字段 (camel)      | 类型转换                                                   |
| ------------------------------------- | --------------------- | ---------------------------------------------------------- |
| `enabled`                             | `enabled`             | 0/1 ↔ boolean                                              |
| `query_params`                        | `queryParams`         | TEXT(JSON) ↔ `[{key,value}]`                               |
| `headers`                             | `headers`             | TEXT(JSON) ↔ `[{key,value}]`                               |
| `content_type`                        | `contentType`         | 原样                                                       |
| `body_template`                       | `bodyTemplate`        | 原样                                                       |
| `success_codes`                       | `successCodes`        | 原样字符串                                                 |
| `timeout_ms`                          | `timeoutMs`           | 原样数字                                                   |
| 其余 `id/name/remark/method/url/sort` | 同名 camel            | 原样（`id` 为整数；新增通道前端不带 `id`，由 DB 自增分配） |
| `created_at`/`updated_at`             | 不下发前端 / 只读展示 | 写库时由后端设置                                           |

### 2.4 发送时的渲染规则

- `url`：先 `renderTemplate(url, payload, encode=true)`，再把 `queryParams`（key 原样、value 渲染并 encode）以 `?a=b&c=d` 形式拼接（已有 `?` 则用 `&`）。
- `headers`：每个 value `renderTemplate(value, payload, encode=false)`；非 GET 且 `content_type` 非空则补 `Content-Type`。
- `body`：GET/DELETE 不带 body；其余 `renderTemplate(body_template, payload, encode=false)`。
- 成功判定：`success_codes` 非空时状态码须在其列表内，否则按 `resp.ok`（2xx）。

占位符：`{{title}}` `{{content}}` `{{time}}` + payload 中任意自定义字段；缺失变量替换为空串。

## 三、后端改动

### 3.1 新增 `server/notifyUtil.js`（领域逻辑，仿 `dataUtil.js` 风格）

- `renderTemplate(tpl, payload, encode)` — 用正则 `/\{\{\s*(\w+)\s*\}\}/g` 替换占位符；`encode=true` 时对值 `encodeURIComponent`；缺失变量替换为空串。
- `checkConfig(channels)` — 校验每个 channel：`name`、`url` 必填，`method` 属于白名单，否则 `throw new Error('格式错误:...')`（与 `dataUtil.checkData` 一致）。
- `sendChannel(channel, payload)` — 按 2.4 渲染 url(含 queryParams)/headers/body，用 `fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) })` 发送。返回 `{ name, ok, status, body }`（body 截断前若干字符；`ok` 依 `successCodes` 判定）。
- `rowToChannel(row)` — 按 2.3 把 D1 行转 camelCase 对象（`enabled` 转 boolean，`query_params`/`headers` `JSON.parse`）。
- D1 访问封装（本模块持有 SQL，service 不直接写 SQL）：
  - `listChannels(env)` — `env.DB.prepare('SELECT * FROM notify_channel ORDER BY sort, id').all()`，每行经 `rowToChannel` 映射为对象数组。
  - `saveChannels(env, channels)` — 因 `id` 为自增主键，用「upsert + 删除缺失」差量保存（保留既有 id，避免每次保存 id 漂移），整体走 `env.DB.batch([...])` 单事务：
    1. 先删除本次未提交的既有行：`DELETE FROM notify_channel WHERE id NOT IN (<提交里带 id 的那些>)`（若全为新增则 `DELETE FROM notify_channel`）。
    2. 逐个 upsert：带 `id` 的 `INSERT INTO notify_channel(id,...) VALUES(?...) ON CONFLICT(id) DO UPDATE SET name=excluded.name, ...`；不带 `id` 的省略 `id` 列 `INSERT`，由自增分配。
    - 写库前转换：`queryParams`/`headers` `JSON.stringify`，`enabled` 转 0/1，`sort` 取数组下标，`updated_at` 用 `util.getCurTime()`（新行同时写 `created_at`），其余缺省走表默认值。
- `notify(env, payload)` — `listChannels(env)` 后对所有 `enabled` 通道逐个 `sendChannel`，单通道异常被 catch 不影响其它，返回结果数组。**这是供其它业务复用的入口。**
- 默认导出上述函数。

### 3.2 修改 `server/service.js`（当前为空 dispatch 表，新增三个方法）

- `getNotifyConfig(body, env)` → `return { channels: await notifyUtil.listChannels(env) }`
- `saveNotifyConfig(body, env)` → `notifyUtil.checkConfig(body.channels)`；`await notifyUtil.saveChannels(env, body.channels)`；返回 `{ ok: true }`
- `testNotify(body, env)` → body 为单个 channel 配置（可未保存）+ 可选 payload；用默认测试 payload（`{ title:'测试通知', content:'来自通知配置模块的测试消息', time: util.getCurTime() }`）调用 `notifyUtil.sendChannel`，返回结果。响应**不含 `error` 字段**以避免触发前端错误协议。
- 文件顶部 `import notifyUtil from './notifyUtil.js'`。

复用：`util.getCurTime`（响应包装由 `server/index.js` 的 `jsonResp` 自动完成，无需路由接线）。D1 绑定为 `env.DB`。`id` 由 D1 自增分配，无需 `genShortId`。

## 四、前端改动

### 4.1 修改 `src/api/index.js`

新增并导出（沿用 `_doFetch` 模式）：

- `getNotifyConfig()` → `_doFetch('/api/getNotifyConfig', {}, false)`（不弹 toast）
- `saveNotifyConfig(config)` → `_doFetch('/api/saveNotifyConfig', config)`
- `testNotify(channel)` → `_doFetch('/api/testNotify', channel, false)`

### 4.2 新增 `src/views/NotifyConfigView.vue`

- `script setup`：`channels = ref([])`，`onMounted` 调 `getNotifyConfig` 回填。
- 「添加通道」按钮 push 一个空 channel（默认 `method='POST'`、`contentType='application/json'`、`timeoutMs=10000`、`enabled=true`、`queryParams=[]`、`headers=[]`）。
- 每个通道一个 `.card`，字段对应表列：name、remark、enabled 开关、method（`<select>`）、url、queryParams（key/value 动态行，可增删）、headers（key/value 动态行，可增删）、contentType（`<select>`：json / x-www-form-urlencoded / text/plain）、bodyTemplate（`<textarea>`）、successCodes、timeoutMs。占位符说明文字（`{{title}}/{{content}}/{{time}}`）置于 body 旁。
- 每通道「测试」按钮 → `api.testNotify(channel)`，用 `alert` 展示返回的 `status`/`body`。
- 「删除通道」用 `useConfirm().showConfirm` 二次确认（仿 HomeView）。
- 「保存」按钮 → `api.saveNotifyConfig({ channels: channels.value })`，成功自动 toast。
- 样式复用 `main.css` 既有类：`.container .card .form-group .form-label .form-input .form-select .btn .btn-primary/secondary/danger`。UI 文案中文、4 空格缩进。

### 4.3 修改 `src/router/index.js`

新增路由 `{ path: '/notify', name: 'notify', component: () => import('../views/NotifyConfigView.vue') }`。

### 4.4 修改 `src/views/HomeView.vue`

在管理页加一个 `<RouterLink to="/notify">通知配置</RouterLink>` 入口。

## 五、关键文件清单

- 新增：`sql/notify.sql`、`server/notifyUtil.js`、`src/views/NotifyConfigView.vue`
- 修改：`wrangler.jsonc`、`server/service.js`、`src/api/index.js`、`src/router/index.js`、`src/views/HomeView.vue`

## 六、前置准备（D1）

- **本地库**：用命令导入建表 SQL（vite plugin / wrangler dev 会用 `.wrangler` 下的本地 SQLite）：
  ```sh
  wrangler d1 execute cicada --local --file=sql/notify.sql
  ```
- **远程库**：由人工手动创建（控制台或 `wrangler d1 create cicada`），手动执行 `sql/notify.sql`，并把 `database_id` 填入 wrangler.jsonc。本设计不做任何远程库的自动创建/迁移操作。

## 七、验证方式

1. 执行本地库导入后 `bun run dev`（VITE_DEV_MODE=true 绕过鉴权，`@cloudflare/vite-plugin` 会用 `.wrangler` 本地 D1），访问 `/notify`。
2. 添加一个通道，URL 指向可观测端点（如 `https://webhook.site/<id>`）。填写 body 模板含 `{{title}}`/`{{content}}`。
3. 点「测试」→ 检查 webhook.site 收到的请求方法/头/body，确认占位符已被测试 payload 替换、URL 占位符已 encode。
4. 点「保存」→ 刷新页面确认配置回填（已落 D1，且既有通道 id 不变）。可选核对落库：
   ```sh
   wrangler d1 execute cicada --local --command "SELECT * FROM notify_channel"
   ```
5. 关闭某通道 `enabled` 后保存，确认 `notify(env,...)` 仅向启用通道发送（可在 service 里临时加一处调用或用第二个测试通道验证）。
6. 校验失败路径：清空 name/url 保存，应返回 `格式错误` 并被前端 500 alert 捕获。
