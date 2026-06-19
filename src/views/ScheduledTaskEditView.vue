<script setup>
import api from '@/api'
import { ref, computed, onMounted } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { nextCronTimes } from '@/utils/cron.js'

const route = useRoute()
const router = useRouter()

// 路由带 id 即编辑，否则新增
const editId = route.params.id ? Number(route.params.id) : null
const isEdit = editId !== null

const channels = ref([])
const task = ref({
    name: '',
    remark: '',
    enabled: true,
    cron: '0 9 * * *',
    title: '',
    content: '',
    channelIds: [],
})

const cronHint = 'cron 表达式（东8区/北京时间），格式「分 时 日 月 周」。示例 0 9 * * * = 每天 9:00'

// 根据当前 cron 实时预览接下来 3 次执行时间；表达式非法返回 null
const cronPreview = computed(() => {
    try {
        return { times: nextCronTimes(task.value.cron, Date.now(), 3) }
    } catch (err) {
        return { error: err.message }
    }
})

const fetchData = async () => {
    const promises = [api.getNotifyConfig()]
    if (isEdit) {
        promises.push(api.getScheduledTasks())
    }
    const [notifyResp, taskResp] = await Promise.all(promises)
    channels.value = notifyResp.channels || []
    if (isEdit && taskResp) {
        const found = (taskResp.tasks || []).find(t => t.id === editId)
        if (found) {
            task.value = found
        } else {
            alert('任务不存在')
            router.push('/')
        }
    }
}

// 切换目标通道勾选
const toggleChannel = (channelId) => {
    const idx = task.value.channelIds.indexOf(channelId)
    if (idx >= 0) {
        task.value.channelIds.splice(idx, 1)
    } else {
        task.value.channelIds.push(channelId)
    }
}

const runNow = async () => {
    const resp = await api.runScheduledTaskNow({
        title: task.value.title,
        content: task.value.content,
        channelIds: task.value.channelIds,
    })
    const results = resp.results || []
    if (results.length === 0) {
        alert('没有可用的通道')
        return
    }
    const text = results.map(r => `${r.name}: ${r.ok ? '成功' : '失败'}（${r.status}）`).join('\n')
    alert(text)
}

const save = async () => {
    if (!task.value.name) {
        alert('请填写任务名称')
        return
    }
    if (!task.value.cron) {
        alert('请填写 cron 表达式')
        return
    }
    await api.saveScheduledTask(task.value)
    router.push('/')
}

onMounted(fetchData)
</script>

<template>
    <div class="container">
        <h1 class="header">{{ isEdit ? '编辑任务' : '添加任务' }}</h1>

        <div style="display: flex; gap: 0.75rem; margin-bottom: 1rem;">
            <RouterLink to="/" class="btn btn-secondary" style="margin-left: 0;">返回</RouterLink>
        </div>

        <div class="card" style="padding: 1.5rem;">
            <div class="form-row">
                <div class="form-col">
                    <label class="form-label required">任务名称</label>
                    <input class="form-input" v-model="task.name" placeholder="如 每日提醒" />
                </div>
                <div class="form-col">
                    <label class="form-label">备注</label>
                    <input class="form-input" v-model="task.remark" placeholder="说明" />
                </div>
                <div class="form-col" style="flex: 0 0 120px;">
                    <label class="form-label">启用</label>
                    <div style="padding-top: 0.5rem;">
                        <input type="checkbox" class="form-check-input" v-model="task.enabled" />
                    </div>
                </div>
            </div>

            <div class="form-group">
                <label class="form-label required">cron 表达式</label>
                <input class="form-input" v-model="task.cron" placeholder="0 9 * * *" />
                <p class="form-help-text">{{ cronHint }}</p>
                <div style="margin-top: 0.5rem; font-size: 0.9rem;">
                    <span style="color: var(--color-gray-500);">接下来执行时间：</span>
                    <span v-if="cronPreview.error" style="color: var(--color-danger, #dc2626);">表达式无效</span>
                    <span v-else-if="cronPreview.times.length === 0" style="color: var(--color-gray-500);">未来一年内无触发</span>
                    <span v-else style="color: var(--color-success, #16a34a);">{{ cronPreview.times.join('　|　') }}</span>
                </div>
            </div>

            <div class="form-row">
                <div class="form-col">
                    <label class="form-label">通知标题</label>
                    <input class="form-input" v-model="task.title" placeholder="payload.title" />
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">通知内容</label>
                <textarea class="form-input form-textarea" v-model="task.content" placeholder="payload.content"></textarea>
            </div>

            <div class="form-group">
                <label class="form-label">目标通道（不选 = 所有启用通道）</label>
                <div v-if="channels.length === 0" style="color: var(--color-gray-500);">
                    暂无通道，请先到「通知配置」添加。
                </div>
                <div v-else style="display: flex; flex-wrap: wrap; gap: 1rem; padding-top: 0.5rem;">
                    <label v-for="channel in channels" :key="channel.id" style="display: flex; align-items: center; gap: 0.35rem;">
                        <input type="checkbox" class="form-check-input"
                            :checked="task.channelIds.includes(channel.id)"
                            @change="toggleChannel(channel.id)" />
                        {{ channel.name }}
                    </label>
                </div>
            </div>

            <div v-if="isEdit" class="form-row" style="color: var(--color-gray-500); font-size: 0.9rem;">
                <div class="form-col">下次执行：{{ task.nextRunAt || '—' }}</div>
                <div class="form-col">上次执行：{{ task.lastRunAt || '—' }}</div>
                <div class="form-col">上次结果：{{ task.lastStatus || '—' }}</div>
            </div>

            <div class="list-item-actions">
                <button class="btn btn-warning btn-sm" @click="runNow">立即执行</button>
                <button class="btn btn-success btn-sm" @click="save">保存</button>
            </div>
        </div>
    </div>
</template>
