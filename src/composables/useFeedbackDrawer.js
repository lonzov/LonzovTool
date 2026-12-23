// 共享的反馈抽屉开关状态，供侧边栏菜单与关于页 CTA 共同唤起
import { ref } from 'vue'

const showFeedbackDrawer = ref(false)
/** 从错误提示进入时携带的预填内容；由反馈抽屉读取后清空 */
const feedbackPrefill = ref(null)

export function useFeedbackDrawer() {
  function openFeedbackDrawer(prefill = null) {
    feedbackPrefill.value = prefill && typeof prefill === 'object' ? prefill : null
    showFeedbackDrawer.value = true
  }

  return { showFeedbackDrawer, feedbackPrefill, openFeedbackDrawer }
}
