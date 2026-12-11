<script setup>
/**
 * 登录、注册、找回密码、控制台验证身份共用的窄卡片外壳。
 *
 * 卡片外上方留一行给页面级导航（登录/注册页签或返回入口）：卡片本身只放表单，
 * 页签不再和表单挤在同一层，切换时表单区高度变化不会带动页签跳动。
 */
defineProps({
  title: { type: String, default: '' },
  description: { type: String, default: '' },
})
</script>

<template>
  <div class="auth-page">
    <div class="auth-stack">
      <div v-if="$slots.topbar" class="auth-topbar">
        <slot name="topbar" />
      </div>

      <section class="auth-card">
        <header v-if="title" class="auth-header">
          <h1 class="auth-title">{{ title }}</h1>
          <p v-if="description" class="auth-desc">{{ description }}</p>
        </header>

        <div class="auth-body">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="auth-footer">
          <slot name="footer" />
        </footer>
      </section>
    </div>
  </div>
</template>

<style scoped>
.auth-page {
  max-width: 1200px;
  padding-top: 24px;
}

/* 页签、返回入口与卡片共用同一条中缝，三者左边缘对齐 */
.auth-stack {
  max-width: 420px;
  margin: 3vh auto 0;
}

.auth-topbar {
  margin-bottom: 25px;
}

.auth-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  /* 页脚分割线要贴到卡片边缘，故不在卡片上留内边距 */
  overflow: hidden;
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.auth-header {
  padding: 18px 18px 0;
}

.auth-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.4;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.auth-desc {
  margin: 4px 0 0;
  font-size: 0.86rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}

.auth-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 18px 18px;
}

.auth-header + .auth-body {
  padding-top: 14px;
}

.auth-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 18px 14px;
  border-top: 1px solid var(--border);
  font-size: 0.86rem;
  color: var(--muted-foreground);
  transition: border-color 0.4s ease, color 0.4s ease;
}

@media (max-width: 560px) {
  .auth-stack {
    margin-top: 2vh;
  }
}
</style>
