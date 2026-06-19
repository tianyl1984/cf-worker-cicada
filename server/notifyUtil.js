import util from './util.js';

const METHOD_WHITELIST = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// 用占位符替换模板：{{title}} {{content}} {{time}} 以及 payload 中任意自定义字段；缺失变量替换为空串
function renderTemplate(tpl, payload, encode) {
    if (!tpl) {
        return '';
    }
    return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => {
        const val = payload[key];
        const str = (val === undefined || val === null) ? '' : String(val);
        return encode ? encodeURIComponent(str) : str;
    });
}

// 校验每个 channel：name、url 必填，method 属于白名单
function checkConfig(channels) {
    if (!Array.isArray(channels)) {
        throw new Error('格式错误: channels 必须为数组');
    }
    for (const channel of channels) {
        if (!channel.name || !channel.url) {
            throw new Error('格式错误:' + JSON.stringify(channel));
        }
        const method = (channel.method || 'POST').toUpperCase();
        if (!METHOD_WHITELIST.includes(method)) {
            throw new Error('格式错误: 不支持的方法 ' + method);
        }
    }
}

// 按渲染规则发送单个通道，返回 { name, ok, status, body }
async function sendChannel(channel, payload) {
    const method = (channel.method || 'POST').toUpperCase();

    // url：先渲染（encode），再拼接 queryParams
    let url = renderTemplate(channel.url, payload, true);
    const queryParams = channel.queryParams || [];
    const pairs = [];
    for (const item of queryParams) {
        if (!item || !item.key) {
            continue;
        }
        pairs.push(`${item.key}=${renderTemplate(item.value || '', payload, true)}`);
    }
    if (pairs.length > 0) {
        url += (url.includes('?') ? '&' : '?') + pairs.join('&');
    }

    // headers：每个 value 渲染（不 encode）
    const headers = {};
    for (const item of (channel.headers || [])) {
        if (!item || !item.key) {
            continue;
        }
        headers[item.key] = renderTemplate(item.value || '', payload, false);
    }

    // body：GET/DELETE 不带 body；其余渲染 bodyTemplate
    let body;
    if (method !== 'GET' && method !== 'DELETE') {
        body = renderTemplate(channel.bodyTemplate || '', payload, false);
        if (channel.contentType) {
            headers['Content-Type'] = channel.contentType;
        }
    }

    const timeoutMs = channel.timeoutMs || 10000;

    try {
        const resp = await fetch(url, {
            method,
            headers,
            body,
            signal: AbortSignal.timeout(timeoutMs)
        });
        const text = await resp.text();
        return {
            name: channel.name,
            ok: isSuccess(resp.status, resp.ok, channel.successCodes),
            status: resp.status,
            body: text.slice(0, 500)
        };
    } catch (err) {
        return {
            name: channel.name,
            ok: false,
            status: 0,
            body: '请求异常:' + err.message
        };
    }
}

// 成功判定：successCodes 非空时状态码须在其列表内，否则按 resp.ok（2xx）
function isSuccess(status, respOk, successCodes) {
    if (successCodes && successCodes.trim()) {
        const codes = successCodes.split(',').map(s => s.trim()).filter(Boolean);
        return codes.includes(String(status));
    }
    return respOk;
}

// 把 D1 行转 camelCase 对象
function rowToChannel(row) {
    return {
        id: row.id,
        name: row.name,
        remark: row.remark,
        enabled: row.enabled === 1,
        method: row.method,
        url: row.url,
        queryParams: JSON.parse(row.query_params || '[]'),
        headers: JSON.parse(row.headers || '[]'),
        contentType: row.content_type,
        bodyTemplate: row.body_template,
        successCodes: row.success_codes,
        timeoutMs: row.timeout_ms,
        sort: row.sort
    };
}

async function listChannels(env) {
    const { results } = await env.DB.prepare('SELECT * FROM notify_channel ORDER BY sort, id').all();
    return (results || []).map(rowToChannel);
}

// 差量保存：保留既有 id（upsert），删除本次未提交的既有行；整体走单事务
async function saveChannels(env, channels) {
    const now = util.getCurTime();
    const statements = [];

    // 1. 删除本次未提交的既有行
    const keepIds = channels.map(c => c.id).filter(id => id !== undefined && id !== null);
    if (keepIds.length > 0) {
        const placeholders = keepIds.map(() => '?').join(',');
        statements.push(
            env.DB.prepare(`DELETE FROM notify_channel WHERE id NOT IN (${placeholders})`).bind(...keepIds)
        );
    } else {
        statements.push(env.DB.prepare('DELETE FROM notify_channel'));
    }

    // 2. 逐个 upsert
    channels.forEach((c, index) => {
        const name = c.name;
        const remark = c.remark || '';
        const enabled = c.enabled ? 1 : 0;
        const method = (c.method || 'POST').toUpperCase();
        const url = c.url;
        const queryParams = JSON.stringify(c.queryParams || []);
        const headers = JSON.stringify(c.headers || []);
        const contentType = c.contentType || 'application/json';
        const bodyTemplate = c.bodyTemplate || '';
        const successCodes = c.successCodes || '';
        const timeoutMs = c.timeoutMs || 10000;
        const sort = index;

        if (c.id !== undefined && c.id !== null) {
            statements.push(
                env.DB.prepare(
                    `INSERT INTO notify_channel
                        (id, name, remark, enabled, method, url, query_params, headers, content_type, body_template, success_codes, timeout_ms, sort, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                     ON CONFLICT(id) DO UPDATE SET
                        name=excluded.name, remark=excluded.remark, enabled=excluded.enabled, method=excluded.method,
                        url=excluded.url, query_params=excluded.query_params, headers=excluded.headers,
                        content_type=excluded.content_type, body_template=excluded.body_template,
                        success_codes=excluded.success_codes, timeout_ms=excluded.timeout_ms,
                        sort=excluded.sort, updated_at=excluded.updated_at`
                ).bind(
                    c.id, name, remark, enabled, method, url, queryParams, headers,
                    contentType, bodyTemplate, successCodes, timeoutMs, sort, now, now
                )
            );
        } else {
            statements.push(
                env.DB.prepare(
                    `INSERT INTO notify_channel
                        (name, remark, enabled, method, url, query_params, headers, content_type, body_template, success_codes, timeout_ms, sort, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
                ).bind(
                    name, remark, enabled, method, url, queryParams, headers,
                    contentType, bodyTemplate, successCodes, timeoutMs, sort, now, now
                )
            );
        }
    });

    await env.DB.batch(statements);
}

// 按 id 删除单个通道
async function deleteChannel(env, id) {
    await env.DB.prepare('DELETE FROM notify_channel WHERE id = ?').bind(id).run();
}

// 供其它业务复用的入口：对所有启用通道逐个发送，单通道异常不影响其它
// channelIds（数组）非空时仅向其中的启用通道发送；为空/未传则向所有启用通道发送
async function notify(env, payload, channelIds) {
    const channels = await listChannels(env);
    const filter = Array.isArray(channelIds) && channelIds.length > 0;
    const results = [];
    for (const channel of channels) {
        if (!channel.enabled) {
            continue;
        }
        if (filter && !channelIds.includes(channel.id)) {
            continue;
        }
        try {
            results.push(await sendChannel(channel, payload));
        } catch (err) {
            results.push({ name: channel.name, ok: false, status: 0, body: '异常:' + err.message });
        }
    }
    return results;
}

export default {
    renderTemplate,
    checkConfig,
    sendChannel,
    rowToChannel,
    listChannels,
    saveChannels,
    deleteChannel,
    notify,
};
