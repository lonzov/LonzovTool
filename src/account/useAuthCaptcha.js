import { ref } from 'vue'
import { useGeetestChallenge } from '../composables/useGeetestChallenge.js'

/**
 * 匿名入口的人机验证。
 *
 * 登录、注册、找回密码三处都要求先过极验，验证通过才发请求；极验不可用时服务端回
 * `captcha_fallback_required`，此时改用 Cloudflare Turnstile 重发同一次请求。
 * 这段编排三处一字不差，抽出来只做一件事：把「过验证 → 拿到一次性凭证」的结果
 * 交给调用方，由调用方带着它构造请求体。
 *
 * @param {(result: object) => void} onVerified 极验通过时的回调，参数是可直接并入请求体的字段集
 */
export function useAuthCaptcha(onVerified) {
  const turnstileVisible = ref(false)
  const turnstileRef = ref(null)
  const captchaError = ref('')
  let fallbackTicket = ''

  const geetest = useGeetestChallenge({
    onSuccess: (result) => {
      captchaError.value = ''
      onVerified(result)
    },
    onCancel: () => {
      captchaError.value = ''
    },
    onError: () => {
      captchaError.value = '人机验证出错了，请刷新页面重试'
    },
  })

  /** 唤起验证；组件未就绪或已损坏时给出可读提示，不静默卡住 */
  function openCaptcha() {
    captchaError.value = ''
    if (geetest.state.value === 'failed') {
      captchaError.value = '人机验证组件加载失败，请刷新页面重试'
      return false
    }
    if (!geetest.open()) {
      captchaError.value = '人机验证还没准备好，请稍等片刻'
      return false
    }
    return true
  }

  /**
   * 把服务端的验证类错误翻译成下一步动作，返回 true 表示已处理。
   * 各页面在 catch 里第一个调用它，剩下的才是自己的业务错误分支。
   */
  function handleCaptchaError(failure) {
    const code = failure?.code
    if (code === 'captcha_fallback_required') {
      const ticket = failure.meta?.fallback_token || ''
      if (!ticket) {
        captchaError.value = '备用验证不可用，请稍后重试'
        return true
      }
      fallbackTicket = ticket
      turnstileVisible.value = true
      captchaError.value = ''
      return true
    }
    if (code === 'captcha_fallback_invalid') {
      turnstileVisible.value = false
      fallbackTicket = ''
      geetest.reset()
      captchaError.value = failure.message || '备用验证已失效，请重试'
      return true
    }
    if (code === 'captcha_failed') {
      if (failure.meta?.provider === 'turnstile') {
        turnstileRef.value?.reset()
        turnstileVisible.value = true
        captchaError.value = failure.message || '备用验证未通过，请重试'
        return true
      }
      geetest.reset()
      fallbackTicket = ''
      captchaError.value = failure.message || '人机验证未通过，请重试'
      return true
    }
    if (code === 'captcha_unavailable') {
      turnstileVisible.value = false
      captchaError.value = failure.message || '暂时无法完成人机验证，请稍后重试'
      return true
    }
    return false
  }

  /** Turnstile 完成后的重发参数；没有降级票据时返回 null，调用方按普通请求发 */
  function buildFallback(turnstileToken) {
    if (!turnstileToken) return null
    return { turnstileToken, fallbackToken: fallbackTicket }
  }

  function closeTurnstile() {
    turnstileVisible.value = false
    fallbackTicket = ''
  }

  return {
    captchaState: geetest.state,
    openCaptcha,
    resetCaptcha: geetest.reset,
    captchaError,
    handleCaptchaError,
    buildFallback,
    turnstileVisible,
    turnstileRef,
    closeTurnstile,
  }
}
