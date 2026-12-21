# 展示：只生成内容，不写进元素条

有些插件的产物不该写进元素条：颜色参考表、指令速查表、一份用法说明。这时返回 `{ display: { markdown } }`，内容会渲染在运行弹窗的展示区，编辑器里的元素条不动。

展示区只渲染Markdown，禁用原始HTML；插件不能添加按钮、输入框或自定义交互（代码块复制等标准Markdown行为由宿主渲染器提供）。展示区不加载外链或相对路径图片，只支持内联的base64位图（PNG / JPEG / WebP），其他图片会被丢弃、只留下alt文本。需要用户拿到文本时，改用 `{ text }` 或 `{ elements }` 写进元素条，再让用户自己复制。一次运行同样只能返回一种结果。

这一篇用宿主提供的颜色表做一张参考表。

## 返回Markdown

```js
/* @plugin
{
  "id": "hello.palette",
  "name": "颜色参考表",
  "version": "1.0.0",
  "apiVersion": 1,
  "description": "把宿主提供的 29 种颜色渲染成一张 Markdown 参考表。",
  "fields": [
    { "key": "material", "type": "switch", "label": "包含材料色", "default": true }
  ]
}
*/

export default {
  generate({ options, palette }) {
    const colors = options.material ? palette : palette.slice(0, 16)
    const rows = colors.map(color => (
      `| ${color.name} | \`§${color.code}\` | ${color.hex} |`
    ))
    const markdown = [
      '## 颜色参考',
      '',
      '| 颜色 | 代码 | HEX |',
      '| --- | --- | --- |',
      ...rows,
    ].join('\n')
    return { display: { markdown } }
  },
}
```

安装后运行，弹窗里会出现一张三列表格。点「生成」也只会更新展示区，不会在元素条里增加任何元素。

## 写法与限制

`markdown` 必须是字符串，可以包含标题、列表、表格、代码块等常见Markdown。

:::warning[注意]
不能写原始HTML，宿主在渲染前会禁用它，插件不能借展示内容往页面里塞东西。图片同样受限：只认 `data:image/png;base64,`、`data:image/jpeg;base64,`、`data:image/webp;base64,` 开头的内联位图，外链、相对路径和其他data URL都会被丢弃为alt文本。
:::

- 内容上限20000字。展示类插件通常不会接近这个上限，除非把一份很长的Markdown内容塞进去。
- 预览随参数自动刷新，不落盘 `input.storage` 的写入；带 `persist` 的字段在参数变化时由宿主立即保存。
- 展示结果没有「应用」这个动作，所以适合查表、对照、阅读这类场景。

---

## 改一改

- 把标题和表头换成自己的说明，比如「§ 样式速查」。
- 加一个 `select` 参数，让用户切换「只看标准色 / 全部颜色」。
- 把表格换成列表，每行写成 `- 绿色：§a`，看看Markdown渲染的差异。

下一篇处理「记住用户上一次的选择」。
