# 参数：让插件可以配置

上一篇的问候语是写死的，只能用一次。给清单加 `fields`，运行弹窗就会自动生成表单；用户填的值会放进 `input.options`，插件按值生成不同结果。

这是插件从「能跑」到「能用」的一步。

## 把问候改成可配置

```js
/* @plugin
{
  "id": "hello.world",
  "name": "Hello World",
  "version": "1.1.0",
  "apiVersion": 1,
  "description": "按参数输出一句问候。",
  "fields": [
    { "key": "name", "type": "text", "label": "称呼", "default": "世界", "placeholder": "想问候谁" },
    {
      "key": "greeting",
      "type": "select",
      "label": "问候语",
      "default": "你好",
      "options": [
        { "label": "你好", "value": "你好" },
        { "label": "Hello", "value": "Hello" },
        { "label": "晚上好", "value": "晚上好" }
      ]
    },
    { "key": "exclaims", "type": "number", "label": "感叹号数量", "default": 1, "min": 0, "max": 5 },
    { "key": "uppercase", "type": "switch", "label": "字母转大写", "default": false }
  ]
}
*/

export default {
  generate({ options }) {
    const name = String(options.name || '').trim() || '世界'
    const exclaims = '!'.repeat(Math.max(0, Math.min(5, Math.floor(Number(options.exclaims) || 0))))
    let text = `${options.greeting}，${name}${exclaims}`
    if (options.uppercase) text = text.toUpperCase()
    return { text: '§a' + text }
  },
}
```

重新导入并覆盖安装，运行弹窗里会多出四个控件。改「称呼」、换「问候语」、拖「感叹号数量」，预览都会跟着变。

## input.options里拿到什么

`options` 一定包含全部字段的key，值来自默认值和用户输入：

| 字段类型 | 值的类型 | 说明 |
| --- | --- | --- |
| `text` / `textarea` | 字符串 | 原样传入，不trim |
| `number` | 数字 | 初始值取 `default`；控件被清空后是 `null` |
| `color` | 字符串 | `#RRGGBB`，没有透明度 |
| `select` | 选项的 `value` | 建议用字符串或数字，避免对象 |
| `switch` | 布尔值 | 只有 `default: true` 时才默认打开 |

## 字段写法

每个字段至少要写 `key` 和 `type`：

| type | 控件 | 额外属性 | 缺省值 |
| --- | --- | --- | --- |
| `text` | 单行输入 | `placeholder` | `''` |
| `textarea` | 多行输入 | `placeholder` | `''` |
| `number` | 数字输入 | `min`、`max` | `0` |
| `color` | 取色器 | — | `#FFFFFF` |
| `select` | 下拉选择 | `options`，必填且非空 | 默认值不在选项里时取第一项 |
| `switch` | 开关 | — | 只有 `default: true` 才为开 |

`key` 有自己的规则：字母或下划线开头，后面可以是字母、数字、下划线、点、短横线，最长32位；同一个插件里不能重复，也不能用 `__proto__`、`prototype`、`constructor`。`label` 不写时直接显示 `key`。

三条容易被忽略的规则：

- `select` 的 `default` 不在 `options` 里时，会退回第一项，不会报错。
- 数字控件被清空时传的是 `null`，不是 `0`，也不是 `default`；插件里要自己兜底。
- 参数数量上限50个；字段对象上不认识的属性会被忽略。

`persist` 是字段级开关：为 `true` 时宿主把该字段值存在本机，下次打开运行弹窗自动恢复。存储键格式是 `plugins-<插件身份>-<字段key>`，与 `input.storage` 共用命名空间；单个值序列化后不超过32KB，最多100个键。插件不用 `input.text` 时，在清单里写 `"textInput": false`，运行弹窗就不再显示输入文本框。

:::warning[注意]
`min` / `max` 只是控件上的输入限制，**不会替插件校验**。用户仍可能通过输入框留下越界值，插件要自己判断并处理；上面的例子用 `Math.min` / `Math.max` 把感叹号数量夹在0–5。
:::

---

## 改一改

- 加一个 `textarea` 类型的「备注」字段，把内容拼到问候语后面。
- 给「问候语」再加一个选项，比如「早上好」。
- 把 `min` 改成0、`max` 改成3，然后在运行弹窗里试试输入10——控件能拦住一部分，但插件里的兜底判断仍然要有。

下一篇处理颜色：取色器给的是 `#RRGGBB`，而游戏里写样式要用 `§` 颜色码，两者之间需要一次转换。
