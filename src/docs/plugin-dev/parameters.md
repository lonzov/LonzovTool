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
  "textInput": false,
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

重新导入并覆盖安装，运行弹窗里会多出四个控件，改「称呼」、换「问候语」、拖「感叹号数量」，预览都会跟着变。（这个问候插件只按字段拼文本、不读 `input.text`，所以清单里用 `"textInput": false` 隐藏了输入框）

## input.options里拿到什么

`options` 一定包含全部字段的key，值来自默认值和用户输入：

| 字段类型            | 值的类型                                                | 说明                                                     |
| ------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| `text` / `textarea` | 字符串                                                  | 原样传入，不trim                                         |
| `number`            | 数字                                                    | 初始值取 `default`；控件被清空后是 `null`                |
| `color`             | 字符串                                                  | `#RRGGBB`，没有透明度                                    |
| `select`            | 选项的 `value`：字符串、有限数字、布尔或 `null`          | 选项值按清单原样传入，不要写对象                         |
| `switch`            | 布尔值                                                  | 只有 `default: true` 时才默认打开                        |
| `checkbox`          | 单选：选项的 `value` 或 `null`；多选：选项 `value` 数组 | 数组按勾选顺序排列；没有选中时单选为 `null`、多选为 `[]` |

## 字段写法

每个字段至少要写 `key`；`type` 可以省略，缺省按 `text` 处理（显式写 `null` 会被拒绝）：

| type       | 控件        | 额外属性                                             | 缺省值                               |
| ---------- | ----------- | ---------------------------------------------------- | ------------------------------------ |
| `text`     | 单行输入    | `placeholder`                                        | `''`                                 |
| `textarea` | 多行输入    | `placeholder`                                        | `''`                                 |
| `number`   | 数字输入    | `min`、`max`（有限数字，不能写数字字符串）           | `default` 不能转成有限数字时为 `0`    |
| `color`    | 取色器      | —                                                    | `#FFFFFF`                            |
| `select`   | 下拉选择    | `options`，必填且非空                                | 默认值不在选项里时取第一项           |
| `switch`   | 开关        | —                                                    | 只有 `default: true` 才为开          |
| `checkbox` | 复选/单选组 | `options`、`style`、`multiple`、`min`、`max`，见下节 | 没有选中时单选为 `null`、多选为 `[]` |

`select` 的 `options` 必填、1–100项，每项可以是标量，或 `{ label, value }`；`value` 支持字符串、有限数字、布尔或 `null`，`label` 是字符串、最多80字。

> **注意**：`key` 需要是ASCII字母或下划线开头，之后只用ASCII字母、数字、下划线、点、短横线，最长32位；同一个插件里不能重复，也不能用 `__proto__`、`prototype`、`constructor`。`label` 要写字符串（最多80字），不写或写空串时显示 `key`（显式 `null` 会被拒绝）；`placeholder` 写字符串或 `null`（最多200字）；`persist`、`multiple` 写布尔值。字段按类型严格校验，类型不符会在导入时报错。

### 选择控件（`checkbox`）

`checkbox` 是一组同款式的选项，单选与多选外观相同，适合让用户从固定选项里选一个或多个。

| 属性                  | 说明                                                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `style`               | 外观：`check`（缺省）对号勾选 / `circle` 圆形选择框 / `rounded` 圆角矩形选择框（与 `circle` 同结构，圆角更小）；整组统一，不能逐项配置               |
| `multiple`            | 是否多选，缺省 `false`；三种样式都可以设为 `true`                                                                                                    |
| `options`             | 必填，1–100 项；每项 `{ label, value }`、`{ label, value, exclusive: true }` 或标量（`label` 同 `value`）；`value` 只能是字符串、有限数字或布尔，不能为 `null` 且不能重复 |
| `exclusive`（选项内） | 设为 `true` 表示互斥项，仅多选生效：选中后只保留该项，其余选项置灰                                                                                   |
| `min` / `max`         | 最少/最多可选项数，写整数。多选缺省 `0` 与选项数，须满足 `0 ≤ min ≤ max ≤ 选项数`；单选 `min` 只能为 `0`/`1`（缺省 0，1 即必选），`max` 只能为 `1`（缺省 1） |
| `default`             | 默认选中值：单选写选项 `value`，多选写数组；不存在的值会被忽略，多选默认值同样受 `exclusive` 与 `max` 约束                                           |

达到 `max` 后其余选项置灰；少于 `min` 时运行弹窗会在字段下方提示并阻止预览与生成。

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

几条容易被忽略的规则：

- `select` 的 `default` 不在 `options` 里时，会退回第一项，不会报错。
- 数字控件被清空时传的是 `null`，不是 `0`，也不是 `default`；插件里要自己兜底。
- 参数数量上限50个；字段对象上不认识的属性会被忽略。
- 清单 `id` 的保留字（`submissions`、`changelog`、`download`、`download-challenge`）不能用作插件 id，和参数 `key` 的保留字是两套规则。
- 清单的 `tags` 必须是字符串数组，元素写数字或对象会直接报错。

`persist` 是字段级开关，只接受布尔值：为 `true` 时宿主把该字段值存在本机，下次打开运行弹窗自动恢复。参数一改就立即保存，不依赖点「生成」。存储按插件 `uid` 隔离，与 `input.storage` 共用同一份键空间；不要让 `input.storage` 的 key 和字段 `key` 相同，否则会互相覆盖。运行弹窗的输入框由清单级 `textInput` 控制，见下节。

:::warning[注意]
`min` / `max` 只是控件上的输入限制，**不会替插件校验**；数字字段的 `min` / `max` 必须是有限数字，不能写成 `"1"` 这样的字符串。用户仍可能通过输入框留下越界值，插件要自己判断并处理；上面的例子用 `Math.min` / `Math.max` 把感叹号数量夹在0–5。
:::

## 清单开关：textInput

`textInput` 不是字段，而是写在清单顶层的布尔值：缺省或写 `null` 按 `true` 处理，写字符串、数字等其它类型会报错。它控制运行弹窗里的「输入文本」框：

- **框里是什么**：里面装的是交给插件的 `input.text`。在编辑器里从文本元素或编辑弹窗打开插件时，会自动填入元素当前的文本；翻译键等没有直接文本的元素为空；从已安装列表直接点运行没有元素来源，框为空。
- **用户能改它**：弹窗打开后可以在这段原文本上临时修改再生成，预览和结果都按修改后的 `input.text` 走。
- **设为 `false` 只隐藏框，不删除 `input.text`**：从元素打开时原文本仍会传入，只是用户不能在弹窗里查看或修改；需要让用户输入的内容请改用 `fields` 的 `text` / `textarea`。

常见场景：

| 插件类型      | 示例                                               | 是否读取 `input.text` | 建议                                                           |
| ------------- | -------------------------------------------------- | --------------------- | -------------------------------------------------------------- |
| 文本加工/替换 | 渐变文字、按分隔符拆行、给每行加编号、按关键词筛选 | 读取原文本            | 保持默认 `true`；从元素打开即自动带入原文，改完直接替换该元素  |
| 模板/生成器   | 雪球菜单模板、指令模板，输出由参数拼出             | 不读取                | 设为 `false`，避免出现用不到的原文输入框，让用户误以为需要填写 |
| 展示/查询     | 颜色参考表、指令速查，只看结果不写入               | 不读取                | 设为 `false`                                                   |

---

## 改一改

- 加一个 `textarea` 类型的「备注」字段，把内容拼到问候语后面。
- 给「问候语」再加一个选项，比如「早上好」。
- 把 `min` 改成0、`max` 改成3，然后在运行弹窗里试试输入10——控件能拦住一部分，但插件里的兜底判断仍然要有。

下一篇处理颜色：取色器给的是 `#RRGGBB`，而游戏里写样式要用 `§` 颜色码，两者之间需要一次转换。
