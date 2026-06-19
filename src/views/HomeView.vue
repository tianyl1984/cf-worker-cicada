<script setup>
import api from '@/api'
import { ref, onMounted } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useConfirm } from '@/composables/useConfirm.js'

const router = useRouter()
const { showConfirm } = useConfirm()

const tasks = ref([])
const channels = ref([])

const fetchData = async () => {
    const [taskResp, notifyResp] = await Promise.all([
        api.getScheduledTasks(),
        api.getNotifyConfig(),
    ])
    tasks.value = taskResp.tasks || []
    channels.value = notifyResp.channels || []
}

// 通道 id 数组 -> 名称展示
const channelNames = (ids) => {
    if (!ids || ids.length === 0) {
        return '全部启用通道'
    }
    return ids
        .map(id => {
            const ch = channels.value.find(c => c.id === id)
            return ch ? ch.name : `#${id}`
        })
        .join('、')
}

const goAdd = () => {
    router.push('/scheduled-task/edit')
}

const goEdit = (task) => {
    router.push(`/scheduled-task/edit/${task.id}`)
}

const removeTask = (task) => {
    showConfirm(async () => {
        await api.deleteScheduledTask(task.id)
        await fetchData()
    })
}

const runNow = async (task) => {
    const resp = await api.runScheduledTaskNow({
        title: task.title,
        content: task.content,
        channelIds: task.channelIds,
    })
    const results = resp.results || []
    if (results.length === 0) {
        alert('没有可用的通道')
        return
    }
    const text = results.map(r => `${r.name}: ${r.ok ? '成功' : '失败'}（${r.status}）`).join('\n')
    alert(text)
}

onMounted(fetchData)
</script>

<template>
    <div class="container">
        <h1 class="header">定时任务</h1>

        <div style="display: flex; gap: 0.75rem; margin-bottom: 1rem;">
            <button class="btn btn-primary" @click="goAdd">添加任务</button>
            <RouterLink to="/notify" class="btn btn-secondary">通知配置</RouterLink>
        </div>

        <div v-for="task in tasks" :key="task.id" class="card" style="margin-bottom: 1rem; padding: 1.25rem;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem;">
                <div style="flex: 1; min-width: 0;">
                    <div style="font-size: 1.1rem; font-weight: 600; margin-bottom: 0.35rem;">
                        {{ task.name }}
                        <span :style="{ color: task.enabled ? 'var(--color-success, #16a34a)' : 'var(--color-gray-500)' }"
                            style="font-size: 0.85rem; font-weight: 400; margin-left: 0.5rem;">
                            {{ task.enabled ? '已启用' : '已停用' }}
                        </span>
                    </div>
                    <div style="color: var(--color-gray-500); font-size: 0.9rem; line-height: 1.7;">
                        <div>cron：<code>{{ task.cron }}</code>（东8区）</div>
                        <div v-if="task.remark">备注：{{ task.remark }}</div>
                        <div>通道：{{ channelNames(task.channelIds) }}</div>
                        <div>下次执行：{{ task.nextRunAt || '—' }}</div>
                        <div>上次执行：{{ task.lastRunAt || '—' }}　结果：{{ task.lastStatus || '—' }}</div>
                    </div>
                </div>
                <div style="display: flex; flex-direction: column; gap: 0.5rem; flex-shrink: 0;">
                    <button class="btn btn-warning btn-sm" @click="runNow(task)">立即执行</button>
                    <button class="btn btn-primary btn-sm" @click="goEdit(task)">编辑</button>
                    <button class="btn btn-danger btn-sm" @click="removeTask(task)">删除</button>
                </div>
            </div>
        </div>

        <div v-if="tasks.length === 0" style="text-align: center; color: var(--color-gray-500); padding: 2rem;">
            暂无任务，点击「添加任务」新增。
        </div>
    </div>
</template>
