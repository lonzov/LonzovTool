<script setup>
import MarkdownRenderer from '../components/MarkdownRenderer.vue'

/**
 * Markdown 排版预览 —— 排版尺度取自 shadcn/typeset，正文栏与文档页同宽（720px），
 * 代码块复制、语言标签、行号与表格横向滚动都在这里一次看全。
 */
const sample = `# 一级标题 Heading 1

## 二级标题 Heading 2

### 三级标题 Heading 3

#### 四级标题 Heading 4

正文段落：这是一段用于观察行高、字号与段间距的文字，混排 English words 与 1234 数字，用来看自动盘古之白的效果。下面包含 **加粗**、*斜体*、~~删除线~~ 与 \`行内代码\`。长链接不应撑破正文栏：https://example.com/a/very/long/path/that/keeps/going/and/going

### 列表

- 无序列表第一项
- 无序列表第二项
  - 嵌套子项
  - 嵌套子项
- 无序列表第三项

1. 有序列表第一项
2. 有序列表第二项
3. 有序列表第三项

### 引用

> 这是一段引用文字，用来观察左侧强调竖线的颜色与缩进。
> 引用可以有多行。

### 代码

行内代码 \`const a = 1\` 与带行号、语言标签与复制按钮的代码块：

\`\`\`js
function greet(name) {
  const message = \`Hello, \${name}\`
  // 注释用来观察语法高亮配色
  return message
}

greet('小舟')
\`\`\`

\`\`\`json
{ "id": "demo.upper", "name": "转大写", "version": "1.0.0" }
\`\`\`

### 表格

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| \`mode\` | string | \`auto\` | 主题模式 |
| \`size\` | number | \`16\` | 字号 |
| \`disabled\` | boolean | \`false\` | 是否禁用 |

### 标注块

GitHub 写法，五档类型 note / tip / important / warning / caution：

> [!NOTE]
> 适合补充背景信息。

> [!TIP]
> 更顺手的做法，属于建议而不是要求。

> [!IMPORTANT]
> 动手之前必须知道的关键结论。

> [!WARNING]
> 可能踩坑或丢数据。

> [!CAUTION]
> 会造成不可逆后果的操作。

容器写法可以自定义标题（\`info\` 与 \`note\` 同色）：

:::tip[自定义标题]
容器内照常按 Markdown 解析，可以夹列表、行内代码与**强调**：

- 列表项一
- 列表项二
:::

:::info[部署上下文]
带空格的表单接受纯自定义标题，同时保持与参考语法兼容。
:::

### 链接与分割线

这是一个[站内链接](/docs)与一个[站外链接](https://www.naiveui.com)。

---

### 流光文字

<span class="shimmer">蓝紫科技流光</span>

<span class="shimmer-bluered">蓝红光谱流光</span>

<span class="shimmer-redgreen">红绿跃迁流光</span>

### 图片

点击图片可打开灯箱，键盘聚焦后回车同样可以打开。

![站点预览](/app-icon/ios/512.png)

引用块与分割线相邻时、标题相邻时的间距表现也一并在此观察。
`
</script>

<template>
  <div class="dev-md">
    <header class="dev-md-head">
      <div>
        <h1>Markdown 排版预览</h1>
        <p>
          开发专用页。渲染的是文档页当前的排版基线：正文栏 720px、15px 基准字号、行高 1.75，
          代码块带语言标签、复制按钮与行号，标注块支持 <code>:::tip[标题]</code> 与
          <code>&gt; [!TIP]</code> 两种写法，图片可点开灯箱。
        </p>
      </div>
      <RouterLink class="dev-md-link" to="/dev/palette">← 返回调色板</RouterLink>
    </header>

    <article class="md-reading">
      <MarkdownRenderer :raw="sample" />
    </article>
  </div>
</template>

<style scoped>
.dev-md {
  color: var(--foreground);
}

/* 预览区与文档页同一宽度：页头也收进这条阅读栏，避免内容窄、页头宽的错位 */
.dev-md-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  width: 100%;
  max-width: 720px;
  margin: 0 auto 28px;
}

.dev-md-head h1 {
  font-size: 24px;
  margin-bottom: 8px;
}

.dev-md-head p {
  color: var(--muted-foreground);
  max-width: 560px;
  line-height: 1.7;
  font-size: 14px;
}

.dev-md-link {
  color: var(--foreground);
  text-decoration: none;
  border-bottom: 1px dashed var(--border-strong);
  padding-bottom: 2px;
  white-space: nowrap;
  font-size: 14px;
  /* 窄栏里放同一行会换行，换行后仍贴右对齐 */
  margin-inline-start: auto;
}

.dev-md-link:hover {
  border-bottom-style: solid;
}
</style>
