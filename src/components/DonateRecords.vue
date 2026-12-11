<script setup>
import { ref, watch, onMounted } from 'vue'
import { donateRecordsData, loadDonateRecords } from '../composables/useSiteData.js'

const records = ref(null)
const loading = ref(true)

function apply(list) {
  records.value = [...(list || [])].sort((a, b) => new Date(b.time) - new Date(a.time))
}

onMounted(async () => {
  try {
    apply(await loadDonateRecords())
  } catch {
    apply([])
  } finally {
    loading.value = false
  }
})

// 接口刷新晚于首次加载时，上面那次已经拿到旧数据，需要跟着换
watch(donateRecordsData, (list) => {
  if (list) apply(list)
})
</script>

<template>
  <div class="donate-records">
    <div class="md-table-scroll">
      <table>
        <thead>
          <tr>
            <th>昵称</th>
            <th>金额</th>
            <th>留言</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading">
            <td>加载中…</td>
            <td>加载中…</td>
            <td>加载中…</td>
          </tr>
          <tr v-else-if="records.length === 0">
            <td colspan="3" style="text-align: center; color: var(--subtle-foreground)">暂无记录</td>
          </tr>
          <tr v-else v-for="(record, index) in records" :key="index">
            <td>
              <a
                v-if="record.link"
                :href="record.link"
                target="_blank"
                rel="noopener noreferrer"
              >{{ record.name }}</a>
              <span v-else>{{ record.name }}</span>
            </td>
            <td>{{ record.amount }}</td>
            <td>{{ record.note }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
/* 表格与链接的观感由 MarkdownRenderer 的正文样式统一提供（本组件只挂在文档页里），
   这里不再自建一套表格皮肤，避免两处样式各自漂移。 */
.donate-records {
  width: 100%;
}
</style>
