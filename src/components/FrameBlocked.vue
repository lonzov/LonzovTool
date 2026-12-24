<script setup>
import AppButton from './ui/AppButton.vue'
</script>

<template>
  <main class="frame-blocked">
    <p class="frame-blocked-kicker">小舟工具箱</p>
    <h1 class="frame-blocked-title">此页面不能在嵌入窗口中打开</h1>
    <p class="frame-blocked-desc">
      登录、账号中心与控制台涉及账号安全，不支持被其他网页通过 iframe 嵌入。
    </p>
    <p class="frame-blocked-desc">
      请直接在浏览器地址栏访问 <strong>tool.lonzov.top</strong>。
    </p>
    <AppButton
      class="frame-blocked-action"
      href="https://tool.lonzov.top/"
      target="_top"
      rel="noopener"
      variant="solid"
    >
      前往官方站点
    </AppButton>
  </main>
</template>

<style scoped>
.frame-blocked {
  min-height: 100vh;
  min-height: 100dvh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px 24px;
  background: var(--background);
  color: var(--foreground);
  text-align: center;
}

.frame-blocked-kicker {
  margin: 0;
  font-size: 14px;
  letter-spacing: 0.08em;
  color: var(--muted-foreground);
}

.frame-blocked-title {
  margin: 0;
  font-size: 24px;
  line-height: 1.35;
  font-weight: 600;
}

.frame-blocked-desc {
  margin: 0;
  max-width: 32em;
  font-size: 14px;
  line-height: 1.7;
  color: var(--muted-foreground);
}

.frame-blocked-desc strong {
  color: var(--foreground);
  font-weight: 600;
}

.frame-blocked-action {
  margin-top: 12px;
}
</style>
