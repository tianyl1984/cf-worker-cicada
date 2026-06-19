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
