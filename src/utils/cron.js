// 前端 cron 计算工具（东8区/北京时间），逻辑与 server/taskUtil.js 一致，用于输入页实时预览下次执行时间。

// epoch 毫秒 -> 北京墙钟字符串 YYYY-MM-DD HH:mm:ss
function formatBjTime(epochMs) {
    const d = new Date(epochMs + 8 * 3600 * 1000)
    const pad = n => String(n).padStart(2, '0')
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
        `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
}

// 取北京墙钟字段：月(1-12) / 日(1-31) / 时(0-23) / 分(0-59) / 周(0-6，0=周日)
function bjFields(epochMs) {
    const d = new Date(epochMs + 8 * 3600 * 1000)
    return {
        month: d.getUTCMonth() + 1,
        dom: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        dow: d.getUTCDay(),
    }
}

// 单段展开成允许值 Set；支持 * | */n | a-b | a,b 及其组合
function parseField(field, min, max) {
    const set = new Set()
    for (const part of field.split(',')) {
        let step = 1
        let range = part
        const slash = part.indexOf('/')
        if (slash >= 0) {
            range = part.slice(0, slash)
            step = parseInt(part.slice(slash + 1), 10)
            if (!Number.isInteger(step) || step <= 0) {
                throw new Error('cron 步长非法 ' + part)
            }
        }
        let lo
        let hi
        if (range === '*') {
            lo = min
            hi = max
        } else if (range.indexOf('-') >= 0) {
            const [a, b] = range.split('-')
            lo = parseInt(a, 10)
            hi = parseInt(b, 10)
        } else {
            lo = parseInt(range, 10)
            hi = lo
        }
        if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) {
            throw new Error('cron 字段越界 ' + part)
        }
        for (let v = lo; v <= hi; v += step) {
            set.add(v)
        }
    }
    return set
}

// 拆 5 段「分 时 日 月 周」
export function parseCron(expr) {
    if (typeof expr !== 'string') {
        throw new Error('cron 必须为字符串')
    }
    const parts = expr.trim().split(/\s+/)
    if (parts.length !== 5) {
        throw new Error('cron 须为 5 段')
    }
    const [minF, hourF, domF, monF, dowF] = parts
    return {
        minute: parseField(minF, 0, 59),
        hour: parseField(hourF, 0, 23),
        dom: parseField(domF, 1, 31),
        month: parseField(monF, 1, 12),
        dow: parseField(dowF.replace(/7/g, '0'), 0, 6),
        domRestricted: domF !== '*',
        dowRestricted: dowF !== '*',
    }
}

// 比对各 Set；dom/dow 采用 Vixie-cron 语义
function matchCron(parsed, epochMs) {
    const f = bjFields(epochMs)
    if (!parsed.minute.has(f.minute)) return false
    if (!parsed.hour.has(f.hour)) return false
    if (!parsed.month.has(f.month)) return false
    const domOk = parsed.dom.has(f.dom)
    const dowOk = parsed.dow.has(f.dow)
    if (parsed.domRestricted && parsed.dowRestricted) {
        return domOk || dowOk
    }
    return domOk && dowOk
}

// 返回严格晚于 fromEpochMs 的接下来 count 个命中时刻的北京时间字符串数组
export function nextCronTimes(cron, fromEpochMs, count) {
    const parsed = parseCron(cron)
    const times = []
    let t = fromEpochMs - (fromEpochMs % 60000) + 60000
    const limit = fromEpochMs + 366 * 24 * 3600 * 1000
    while (t <= limit && times.length < count) {
        if (matchCron(parsed, t)) {
            times.push(formatBjTime(t))
        }
        t += 60000
    }
    return times
}
