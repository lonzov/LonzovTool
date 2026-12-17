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
| `checkbox` | 单选：选项的 `value` 或 `null`；多选：选项 `value` 数组 | 数组按勾选顺序排列；没有选中时单选为 `null`、多选为 `[]` |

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
| `checkbox` | 复选/单选组 | `options`、`style`、`multiple`、`min`、`max`，见下节 | 没有选中时单选为 `null`、多选为 `[]` |

`key` 有自己的规则：字母或下划线开头，后面可以是字母、数字、下划线、点、短横线，最长32位；同一个插件里不能重复，也不能用 `__proto__`、`prototype`、`constructor`。`label` 不写时直接显示 `key`。

### 选择控件（`checkbox`）

`checkbox` 是一组同款式的选项，三种样式整组统一、不能逐项配置；单选与多选只是选择逻辑不同，选项外观相同：

| `style` | 外观（单选/多选相同） |
| --- | --- |
| `check`（缺省） | 对号勾选（Checkbox） |
| `circle` | 圆形选择框（Radio 外观） |
| `rounded` | 圆角矩形选择框（与 `circle` 相同的 Radio 结构，仅选择框圆角更小） |

`options` 必填且非空，最多100项，每项是 `{ label, value }` 或 `{ label, value, exclusive: true }`，也可以简写成标量；`value` 只能是字符串、数字或布尔且不能重复。`multiple` 缺省为 `false`（单选），三种样式都可以设 `"multiple": true` 切到多选。选择控件适合让用户从固定选项里选一个或多个。

- **互斥项**：给选项加 `"exclusive": true`。多选时选中它只会留下它自己，其余选项自动置灰；取消勾选后恢复。单选本身就是互斥，这个标记不起额外作用。
- **最少/最多**：多选的 `min` 默认 0、`max` 默认选项数，必须是整数且 `0 ≤ min ≤ max ≤ 选项数`；达到 `max` 后其余选项置灰，少于 `min` 时运行弹窗会提示并阻止生成。单选 `min` 只能是 0 或 1（默认 0），`max` 只能是 1（默认 1），`min: 1` 即必选。
- **默认值**：单选写一个选项 `value`，多选写 `value` 数组；不存在的值会被忽略。多选默认值也受互斥与 `max` 约束；若仍不满足 `min`，打开弹窗就会提示先补选。
- 单选时 `circle` / `rounded` 选中后不能取消；`check` 单选在 `min: 0` 时可以再点一次取消。多选时三种样式都可以取消已选项，低于 `min` 会提示。

```json
{
  "key": "effects",
  "type": "checkbox",
  "label": "文字效果",
  "style": "check",
  "multiple": true,
  "min": 1,
  "max": 3,
  "default": ["bold"],
  "options": [
    { "label": "粗体", "value": "bold" },
    { "label": "斜体", "value": "italic" },
    { "label": "无效果", "value": "none", "exclusive": true }
  ]
}
```

插件里按多选数组处理：`const effects = Array.isArray(options.effects) ? options.effects : []`；单选则判断 `options.xxx === '某个值'`（未选为 `null`）。

三条容易被忽略的规则：

- `select` 的 `default` 不在 `options` 里时，会退回第一项，不会报错。
- 数字控件被清空时传的是 `null`，不是 `0`，也不是 `default`；插件里要自己兜底。
- 参数数量上限50个；字段对象上不认识的属性会被忽略。

`persist` 是字段级开关：为 `true` 时宿主把该字段值存在本机，下次打开运行弹窗自动恢复。存储按插件身份隔离，与 `input.storage` 共用命名空间；单个值序列化后不超过32KB，最多100个键。插件不用 `input.text` 时，在清单里写 `"textInput": false`，运行弹窗就不再显示输入文本框。

:::warning[注意]
`min` / `max` 只是控件上的输入限制，**不会替插件校验**。用户仍可能通过输入框留下越界值，插件要自己判断并处理；上面的例子用 `Math.min` / `Math.max` 把感叹号数量夹在0–5。
:::

---

## 改一改

- 加一个 `textarea` 类型的「备注」字段，把内容拼到问候语后面。
- 给「问候语」再加一个选项，比如「早上好」。
- 把 `min` 改成0、`max` 改成3，然后在运行弹窗里试试输入10——控件能拦住一部分，但插件里的兜底判断仍然要有。

下一篇处理颜色：取色器给的是 `#RRGGBB`，而游戏里写样式要用 `§` 颜色码，两者之间需要一次转换。
