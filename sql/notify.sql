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
