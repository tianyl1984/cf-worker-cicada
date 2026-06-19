import util from './util.js';
import notifyUtil from './notifyUtil.js';

// ---------------- cron 匹配器（东8区，无三方依赖） ----------------

// 取北京墙钟字段：年 / 月(1-12) / 日(1-31) / 时(0-23) / 分(0-59) / 周(0-6，0=周日)
function bjFields(epochMs) {
    const d = new Date(epochMs + 8 * 3600 * 1000);
    return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        dom: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        dow: d.getUTCDay(), // 0=周日
    };
}

// 把单个 cron 段展开成允许值 Set；支持 * | */n | a-b | a,b 及其组合
function parseField(field, min, max) {
    const set = new Set();
    for (const part of field.split(',')) {
        let step = 1;
        let range = part;
        const slash = part.indexOf('/');
        if (slash >= 0) {
            range = part.slice(0, slash);
            step = parseInt(part.slice(slash + 1), 10);
            if (!Number.isInteger(step) || step <= 0) {
                throw new Error('格式错误: cron 步长非法 ' + part);
            }
        }
        let lo;
        let hi;
        if (range === '*') {
            lo = min;
            hi = max;
        } else if (range.indexOf('-') >= 0) {
            const [a, b] = range.split('-');
            lo = parseInt(a, 10);
            hi = parseInt(b, 10);
        } else {
            lo = parseInt(range, 10);
            hi = lo;
        }
        if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) {
            throw new Error('格式错误: cron 字段越界 ' + part);
        }
        for (let v = lo; v <= hi; v += step) {
            set.add(v);
        }
    }
    return set;
}

// 拆 5 段「分 时 日 月 周」，返回各段允许值 Set；并标记 dom/dow 是否被限定（非 *）
function parseCron(expr) {
    if (typeof expr !== 'string') {
        throw new Error('格式错误: cron 必须为字符串');
    }
    const parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) {
        throw new Error('格式错误: cron 须为 5 段，实际 ' + parts.length);
    }
    const [minF, hourF, domF, monF, dowF] = parts;
    return {
        minute: parseField(minF, 0, 59),
        hour: parseField(hourF, 0, 23),
        dom: parseField(domF, 1, 31),
        month: parseField(monF, 1, 12),
        // 周允许 0-7，7 也视为周日
        dow: parseField(dowF.replace(/7/g, '0'), 0, 6),
        domRestricted: domF !== '*',
        dowRestricted: dowF !== '*',
    };
}

// 用 bjFields 比对各 Set；dom 与 dow 采用 Vixie-cron 语义
function matchCron(parsed, epochMs) {
    const f = bjFields(epochMs);
    if (!parsed.minute.has(f.minute)) {
        return false;
    }
    if (!parsed.hour.has(f.hour)) {
        return false;
    }
    if (!parsed.month.has(f.month)) {
        return false;
    }
    const domOk = parsed.dom.has(f.dom);
    const dowOk = parsed.dow.has(f.dow);
    // 两者都被限定 -> 或；否则 -> 与
    if (parsed.domRestricted && parsed.dowRestricted) {
        return domOk || dowOk;
    }
    return domOk && dowOk;
}

// 返回严格晚于 fromEpochMs 的下一个 cron 命中时刻的北京时间字符串；不可达则返回空串
function nextCronTime(cron, fromEpochMs) {
    const parsed = parseCron(cron);
    // 从下一分钟起按分钟步进；对齐到整分钟边界
    let t = fromEpochMs - (fromEpochMs % 60000) + 60000;
    const limit = fromEpochMs + 366 * 24 * 3600 * 1000;
    while (t <= limit) {
        if (matchCron(parsed, t)) {
            return util.formatBjTime(t);
        }
        t += 60000;
    }
    return '';
}

// ---------------- CRUD / 持久化 ----------------

// D1 行 -> camelCase 对象
function rowToTask(row) {
    return {
        id: row.id,
        name: row.name,
        remark: row.remark,
        enabled: row.enabled === 1,
        cron: row.cron,
        title: row.title,
        content: row.content,
        channelIds: (row.channel_ids || '').split(',').map(s => s.trim()).filter(Boolean).map(Number),
        nextRunAt: row.next_run_at,
        lastRunAt: row.last_run_at,
        lastStatus: row.last_status,
        sort: row.sort,
    };
}

async function listTasks(env) {
    const { results } = await env.DB.prepare('SELECT * FROM scheduled_task ORDER BY sort, id').all();
    return (results || []).map(rowToTask);
}

// 校验数组：每项 name 必填、cron 必填且可解析
function checkTasks(tasks) {
    if (!Array.isArray(tasks)) {
        throw new Error('格式错误: tasks 必须为数组');
    }
    for (const task of tasks) {
        if (!task.name || !task.cron) {
            throw new Error('格式错误:' + JSON.stringify(task));
        }
        parseCron(task.cron); // 不合法直接抛错
    }
}

// 差量保存：保留既有 id（upsert），删除本次未提交的既有行；整体走单事务
async function saveTasks(env, tasks) {
    const now = util.nowBjTime();
    const statements = [];

    // 1. 删除本次未提交的既有行
    const keepIds = tasks.map(t => t.id).filter(id => id !== undefined && id !== null);
    if (keepIds.length > 0) {
        const placeholders = keepIds.map(() => '?').join(',');
        statements.push(
            env.DB.prepare(`DELETE FROM scheduled_task WHERE id NOT IN (${placeholders})`).bind(...keepIds)
        );
    } else {
        statements.push(env.DB.prepare('DELETE FROM scheduled_task'));
    }

    // 2. 逐个 upsert
    tasks.forEach((t, index) => {
        const name = t.name;
        const remark = t.remark || '';
        const enabled = t.enabled ? 1 : 0;
        const cron = t.cron;
        const title = t.title || '';
        const content = t.content || '';
        const channelIds = (t.channelIds || []).join(',');
        // 重算 next_run_at，确保新建/改了 cron 的任务立刻有正确的下次执行时间
        const nextRunAt = nextCronTime(cron, Date.now());
        const sort = index;

        if (t.id !== undefined && t.id !== null) {
            statements.push(
                env.DB.prepare(
                    `INSERT INTO scheduled_task
                        (id, name, remark, enabled, cron, title, content, channel_ids, next_run_at, sort, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                     ON CONFLICT(id) DO UPDATE SET
                        name=excluded.name, remark=excluded.remark, enabled=excluded.enabled, cron=excluded.cron,
                        title=excluded.title, content=excluded.content, channel_ids=excluded.channel_ids,
                        next_run_at=excluded.next_run_at, sort=excluded.sort, updated_at=excluded.updated_at`
                ).bind(
                    t.id, name, remark, enabled, cron, title, content, channelIds, nextRunAt, sort, now, now
                )
            );
        } else {
            statements.push(
                env.DB.prepare(
                    `INSERT INTO scheduled_task
                        (name, remark, enabled, cron, title, content, channel_ids, next_run_at, sort, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?)`
                ).bind(
                    name, remark, enabled, cron, title, content, channelIds, nextRunAt, sort, now, now
                )
            );
        }
    });

    await env.DB.batch(statements);
}

// 单个任务 upsert（不影响其它任务）：新增返回自增 id，更新返回原 id
// 更新时不覆盖 last_run_at/last_status/sort/created_at（执行历史与排序保留）
async function saveTask(env, task) {
    const now = util.nowBjTime();
    const name = task.name;
    const remark = task.remark || '';
    const enabled = task.enabled ? 1 : 0;
    const cron = task.cron;
    const title = task.title || '';
    const content = task.content || '';
    const channelIds = (task.channelIds || []).join(',');
    // 重算 next_run_at，确保新建/改了 cron 的任务立刻有正确的下次执行时间
    const nextRunAt = nextCronTime(cron, Date.now());

    if (task.id !== undefined && task.id !== null) {
        await env.DB
            .prepare(
                `UPDATE scheduled_task SET
                    name=?, remark=?, enabled=?, cron=?, title=?, content=?, channel_ids=?, next_run_at=?, updated_at=?
                 WHERE id=?`
            )
            .bind(name, remark, enabled, cron, title, content, channelIds, nextRunAt, now, task.id)
            .run();
        return task.id;
    }
    // 新增：sort 取当前最大值 +1
    const row = await env.DB.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS next_sort FROM scheduled_task').first();
    const sort = row ? row.next_sort : 0;
    const res = await env.DB
        .prepare(
            `INSERT INTO scheduled_task
                (name, remark, enabled, cron, title, content, channel_ids, next_run_at, sort, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`
        )
        .bind(name, remark, enabled, cron, title, content, channelIds, nextRunAt, sort, now, now)
        .run();
    return res.meta.last_row_id;
}

// 按 id 删除单个任务
async function deleteTask(env, id) {
    await env.DB.prepare('DELETE FROM scheduled_task WHERE id = ?').bind(id).run();
}

// ---------------- 调度入口 ----------------

async function runDueTasks(env, scheduledTimeMs) {
    const nowStr = util.formatBjTime(scheduledTimeMs);
    const { results } = await env.DB
        .prepare("SELECT * FROM scheduled_task WHERE enabled=1 AND (next_run_at='' OR next_run_at<=?)")
        .bind(nowStr)
        .all();
    const tasks = (results || []).map(rowToTask);

    for (const task of tasks) {
        try {
            // 重算下次执行时间（严格晚于本次触发时刻）
            const nextRunAt = nextCronTime(task.cron, scheduledTimeMs);
            const payload = { title: task.title, content: task.content, time: nowStr };
            const sendResults = await notifyUtil.notify(env, payload, task.channelIds);
            const okCount = sendResults.filter(r => r.ok).length;
            const lastStatus = `成功 ${okCount}/${sendResults.length} 通道`;
            await env.DB
                .prepare('UPDATE scheduled_task SET next_run_at=?, last_run_at=?, last_status=? WHERE id=?')
                .bind(nextRunAt, nowStr, lastStatus, task.id)
                .run();
        } catch (err) {
            // 记录错误，把 next_run_at 推到远期（约 1 年后），避免每次触发都重试坏任务
            const far = util.formatBjTime(scheduledTimeMs + 366 * 24 * 3600 * 1000);
            await env.DB
                .prepare('UPDATE scheduled_task SET next_run_at=?, last_run_at=?, last_status=? WHERE id=?')
                .bind(far, nowStr, '执行异常:' + err.message, task.id)
                .run();
        }
    }
}

export default {
    bjFields,
    parseCron,
    matchCron,
    nextCronTime,
    rowToTask,
    listTasks,
    checkTasks,
    saveTasks,
    saveTask,
    deleteTask,
    runDueTasks,
};
