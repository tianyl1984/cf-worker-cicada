import util from './util.js';
import dataUtil from './dataUtil.js';
import notifyUtil from './notifyUtil.js';
import taskUtil from './taskUtil.js';

export default {

    async getNotifyConfig(body, env) {
        return { channels: await notifyUtil.listChannels(env) };
    },

    async saveNotifyConfig(body, env) {
        notifyUtil.checkConfig(body.channels);
        await notifyUtil.saveChannels(env, body.channels);
        return { ok: true };
    },

    async deleteNotifyChannel(body, env) {
        await notifyUtil.deleteChannel(env, body.id);
        return { ok: true };
    },

    async testNotify(body, env) {
        const payload = body.payload || {
            title: '测试通知',
            content: '来自通知配置模块的测试消息',
            time: util.getCurTime()
        };
        // 响应不含 error 字段，避免触发前端错误协议
        return await notifyUtil.sendChannel(body, payload);
    },

    async getScheduledTasks(body, env) {
        return { tasks: await taskUtil.listTasks(env) };
    },

    async saveScheduledTasks(body, env) {
        taskUtil.checkTasks(body.tasks);
        await taskUtil.saveTasks(env, body.tasks);
        return { ok: true };
    },

    async saveScheduledTask(body, env) {
        taskUtil.checkTasks([body.task]);
        const id = await taskUtil.saveTask(env, body.task);
        return { ok: true, id };
    },

    async deleteScheduledTask(body, env) {
        await taskUtil.deleteTask(env, body.id);
        return { ok: true };
    },

    // 立即执行/测试：不写 error 字段，避免触发前端错误协议
    async runScheduledTaskNow(body, env) {
        const payload = { title: body.title, content: body.content, time: util.nowBjTime() };
        return { results: await notifyUtil.notify(env, payload, body.channelIds || []) };
    },

}
