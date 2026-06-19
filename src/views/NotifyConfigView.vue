<script setup>
import api from '@/api'
import { ref, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { useConfirm } from '@/composables/useConfirm.js'

const { showConfirm } = useConfirm()

const channels = ref([])

const placeholderHint = '可用占位符：{{title}} {{content}} {{time}} 以及自定义字段；GET/DELETE 不发送请求体。'

const fetchData = async () => {
    const resp = await api.getNotifyConfig()
    channels.value = resp.channels || []
}

const addChannel = () => {
    channels.value.push({
        name: '',
        remark: '',
        enabled: true,
        method: 'POST',
        url: '',
        queryParams: [],
        headers: [],
        contentType: 'application/json',
        bodyTemplate: '',
        successCodes: '',
        timeoutMs: 10000,
    })
}

const removeChannel = (index) => {
    showConfirm(async () => {
        const channel = channels.value[index]
        // 已落库的通道（带 id）走接口删除；未保存的新增通道仅本地移除
        if (channel.id !== undefined && channel.id !== null) {
            await api.deleteNotifyChannel(channel.id)
        }
        channels.value.splice(index, 1)
    })
}

const addPair = (list) => {
    list.push({ key: '', value: '' })
}

const removePair = (list, index) => {
    list.splice(index, 1)
}

const testChannel = async (channel) => {
    const result = await api.testNotify(channel)
    alert(`状态码: ${result.status}\n是否成功: ${result.ok}\n响应内容:\n${result.body}`)
}

const save = async () => {
    await api.saveNotifyConfig({ channels: channels.value })
    await fetchData()
}

onMounted(fetchData)
</script>

<template>
    <div class="container">
        <h1 class="header">通知配置</h1>

        <div style="display: flex; gap: 0.75rem; margin-bottom: 1rem;">
            <RouterLink to="/" class="btn btn-secondary" style="margin-left: 0;">返回</RouterLink>
            <button class="btn btn-primary" @click="addChannel">添加通道</button>
        </div>

        <div v-for="(channel, cIndex) in channels" :key="cIndex" class="card" style="margin-bottom: 1.5rem; padding: 1.5rem;">
            <div class="form-row">
                <div class="form-col">
                    <label class="form-label required">通道名称</label>
                    <input class="form-input" v-model="channel.name" placeholder="如 Bark/钉钉" />
                </div>
                <div class="form-col">
                    <label class="form-label">备注</label>
                    <input class="form-input" v-model="channel.remark" placeholder="说明" />
                </div>
                <div class="form-col" style="flex: 0 0 120px;">
                    <label class="form-label">启用</label>
                    <div style="padding-top: 0.5rem;">
                        <input type="checkbox" class="form-check-input" v-model="channel.enabled" />
                    </div>
                </div>
            </div>

            <div class="form-row">
                <div class="form-col" style="flex: 0 0 140px;">
                    <label class="form-label">方法</label>
                    <select class="form-input form-select" v-model="channel.method">
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                        <option value="DELETE">DELETE</option>
                    </select>
                </div>
                <div class="form-col">
                    <label class="form-label required">请求地址</label>
                    <input class="form-input" v-model="channel.url" placeholder="https://... 支持 {{title}} 占位符" />
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">查询参数 Query</label>
                <div v-for="(pair, pIndex) in channel.queryParams" :key="pIndex" class="form-row" style="margin-bottom: 0.5rem;">
                    <input class="form-input form-col" v-model="pair.key" placeholder="key" />
                    <input class="form-input form-col" v-model="pair.value" placeholder="value 支持占位符" />
                    <button class="btn btn-danger btn-sm" @click="removePair(channel.queryParams, pIndex)">删除</button>
                </div>
                <button class="btn btn-secondary btn-sm" @click="addPair(channel.queryParams)">添加参数</button>
            </div>

            <div class="form-group">
                <label class="form-label">请求头 Headers</label>
                <div v-for="(pair, hIndex) in channel.headers" :key="hIndex" class="form-row" style="margin-bottom: 0.5rem;">
                    <input class="form-input form-col" v-model="pair.key" placeholder="key" />
                    <input class="form-input form-col" v-model="pair.value" placeholder="value 支持占位符" />
                    <button class="btn btn-danger btn-sm" @click="removePair(channel.headers, hIndex)">删除</button>
                </div>
                <button class="btn btn-secondary btn-sm" @click="addPair(channel.headers)">添加请求头</button>
            </div>

            <div class="form-row">
                <div class="form-col">
                    <label class="form-label">Content-Type</label>
                    <select class="form-input form-select" v-model="channel.contentType">
                        <option value="application/json">application/json</option>
                        <option value="application/x-www-form-urlencoded">application/x-www-form-urlencoded</option>
                        <option value="text/plain">text/plain</option>
                    </select>
                </div>
                <div class="form-col">
                    <label class="form-label">成功状态码</label>
                    <input class="form-input" v-model="channel.successCodes" placeholder="如 200,204，留空则按 2xx" />
                </div>
                <div class="form-col">
                    <label class="form-label">超时（毫秒）</label>
                    <input class="form-input" type="number" v-model.number="channel.timeoutMs" />
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">请求体模板</label>
                <textarea class="form-input form-textarea" v-model="channel.bodyTemplate"
                    placeholder='请求体模板，支持占位符'></textarea>
                <p class="form-help-text">{{ placeholderHint }}</p>
            </div>

            <div class="list-item-actions">
                <button class="btn btn-warning btn-sm" @click="testChannel(channel)">测试</button>
                <button class="btn btn-danger btn-sm" @click="removeChannel(cIndex)">删除通道</button>
                <button class="btn btn-success btn-sm" @click="save">保存</button>
            </div>
        </div>

        <div v-if="channels.length === 0" style="text-align: center; color: var(--color-gray-500); padding: 2rem;">
            暂无通道，点击「添加通道」新增。
        </div>
    </div>
</template>
