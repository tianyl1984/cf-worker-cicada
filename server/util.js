function jsonResp(obj) {
    const headers = new Headers();
    headers.append('Content-Type', 'application/json; charset=utf-8');
    const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
    return new Response(body, { headers });
}

function textResp(text) {
    const headers = new Headers();
    headers.append('Content-Type', 'text/plain; charset=utf-8');
    return new Response(text, { headers });
}

function genUUID() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
        const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15) | (c === "y" ? 8 : 0);
        return r.toString(16);
    });
}

function getCurTime() {
    const date = new Date();
    const pad = n => String(n).padStart(2, '0');
    const year = date.getFullYear();
    const month = pad(date.getMonth() + 1); // 月份从 0 开始
    const day = pad(date.getDate());
    const hours = pad(date.getHours());
    const minutes = pad(date.getMinutes());
    const seconds = pad(date.getSeconds());
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// 把 epoch 毫秒转成北京墙钟字符串 YYYY-MM-DD HH:mm:ss（东8区/UTC+8）
function formatBjTime(epochMs) {
    const date = new Date(epochMs + 8 * 3600 * 1000);
    const pad = n => String(n).padStart(2, '0');
    const year = date.getUTCFullYear();
    const month = pad(date.getUTCMonth() + 1);
    const day = pad(date.getUTCDate());
    const hours = pad(date.getUTCHours());
    const minutes = pad(date.getUTCMinutes());
    const seconds = pad(date.getUTCSeconds());
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// 当前北京时间字符串
function nowBjTime() {
    return formatBjTime(Date.now());
}

function getTimestampSeconds() {
  return Math.floor(Date.now() / 1000);
}

// 转换为 Base36
function genShortId(ts = getTimestampSeconds()) {
  return ts.toString(36);
}

async function getEnvData(env, key, defaultValue) {
    const data = await env.data.get(key);
    if (data === null) {
        return defaultValue;
    }
    return JSON.parse(data);
}

async function saveEnvData(env, key, value) {
    return await env.data.put(key, JSON.stringify(value));
}

export default {
    jsonResp,
    textResp,
    genUUID,
    genShortId,
    getCurTime,
    formatBjTime,
    nowBjTime,
    getEnvData,
    saveEnvData,
}