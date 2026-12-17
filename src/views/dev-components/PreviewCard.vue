<script setup>
import { computed } from 'vue'
import { ITEMS } from './inventory.js'

const props = defineProps({
  /** 与 inventory.js 中的条目 id 一致，同时作为页面内锚点 */
  id: { type: String, required: true },
})

const item = computed(() => ITEMS[props.id])
</script>

<template>
  <article :id="id" class="dc-card">
    <header class="dc-card__head">
      <div class="dc-card__heading">
        <h3 class="dc-card__name">{{ item.name }}</h3>
        <span class="dc-card__label">{{ item.label }}</span>
      </div>
      <span class="dc-card__source" :title="item.source">{{ item.source }}</span>
    </header>
    <p class="dc-card__desc">{{ item.desc }}</p>
    <div class="dc-card__body">
      <slot />
    </div>
  </article>
</template>
