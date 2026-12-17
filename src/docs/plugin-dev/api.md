# 插件接口列表

这一页只列接口、字段和硬性规则，供已经会写插件的人查阅。从零开始学写插件，看侧边栏「快速开始」下的教程。

以下内容对应宿主 `apiVersion: 1`；长度均按UTF-16字符数计算。

---

## 包格式与限制

- **单文件 `.js`**：文件开头一个 `/* @plugin {JSON} */` 块（块内必须是严格JSON，必须在代码之前），后面接ES module。
- **`.zip` 包**：`manifest.json`、入口脚本（`entry`，默认 `index.js`）、可选图标、可选更新日志；压缩包内可以套一层目录。
- 沙箱不加载外部模块：静态 `import`、动态 `import()` 与 `export … from` 都不可用；`eval` / `new Function` 被 CSP 禁用。所有代码必须打进入口文件。
- 单文件与入口脚本都不超过2 MB。

| 文件                                       | 限制                         |
| ------------------------------------------ | ---------------------------- |
| `manifest.json`                            | 64 KB                        |
| 入口脚本                                   | 2 MB                         |
| 图标 `icon.png` / `icon.jpg` / `icon.webp` | 512 KB；导入后压成64px缩略图 |
| `changelog` 指向的markdown                 | 5 KB，必须是 `.md`           |
| 解压后总大小                               | 8 MB                         |
| 压缩包条目数                               | 200                          |

---

## 清单字段

| 字段          | 类型     | 必填 | 说明                                                                               |
| ------------- | -------- | ---- | ---------------------------------------------------------------------------------- |
| `id`          | string   | ✓    | 2–64位，字母、数字、点、下划线、短横线，以字母或数字开头；只在本作者命名空间内唯一 |
| `name`        | string   | ✓    | 显示名称                                                                           |
| `version`     | string   | ✓    | 2–4段数字，每段最多4位，如 `1.0.0`                                                 |
| `apiVersion`  | number   |      | 目前只能为 `1`，缺省按1处理                                                        |
| `author`      | string   |      | 自报署名；市场里的作者以提交账号为准，不参与身份判定                               |
| `description` | string   |      | 卡片说明                                                                           |
| `category`    | string   |      | 分类，缺省显示「生成器」                                                           |
| `tags`        | string[] |      | 最多6个，每个最多20字                                                              |
| `fields`      | object[] |      | 参数表单，见下一节                                                                 |
| `textInput`   | boolean  |      | 运行弹窗是否显示输入文本框，缺省 `true`；插件不用 `input.text` 时设为 `false`      |
| `entry`       | string   |      | 仅zip：入口脚本相对路径，默认 `index.js`                                           |
| `license`     | string   |      | `closed` / `no-modify` / `metadata-open` / `open-attribution` / `open`             |
| `changelog`   | string   |      | 仅zip：更新日志的相对路径，必须以 `.md` 结尾                                       |

---

## 参数：`fields`

`fields` 是数组，最多50项。每一项都是对象：

| 属性          | 适用            | 说明                                                                                                                           |
| ------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `key`         | 全部            | 必填；字母或下划线开头，后续字母、数字、下划线、点、短横线，最长32位；不能重复，不能用 `__proto__`、`prototype`、`constructor` |
| `type`        | 全部            | `text` / `textarea` / `number` / `color` / `select` / `switch` / `checkbox`，缺省 `text`                                     |
| `label`       | 全部            | 控件标题，缺省显示 `key`                                                                                                       |
| `default`     | 全部            | 默认值，规则见下表                                                                                                             |
| `placeholder` | text / textarea | 输入提示                                                                                                                       |
| `min` / `max` | number / checkbox | number：约束控件输入（**不会替插件校验**）；checkbox：最少/最多可选项数，不满足时无法生成                                   |
| `options`     | select / checkbox | 必填且非空，最多100项；具体规则见下表及「选择控件」                                                                          |
| `style`       | checkbox        | `check`（对号勾选，缺省）/ `circle`（圆形）/ `rounded`（圆角矩形）；整组统一，不能逐项配置                                     |
| `multiple`    | checkbox        | 是否多选，缺省 `false`（单选）；三种样式都支持多选                                                                             |
| `persist`     | 全部            | 为 `true` 时由宿主保存该字段值，下次打开运行弹窗恢复；只覆盖字段，`input.text` 不参与                                          |

| `type`     | 控件     | 值的类型          | 缺省值                                                  |
| ---------- | -------- | ----------------- | ------------------------------------------------------- |
| `text`     | 单行输入 | string            | `''`                                                    |
| `textarea` | 多行输入 | string            | `''`                                                    |
| `number`   | 数字输入 | number            | 初始取 `default`，不是数字时为 `0`；控件清空后是 `null` |
| `color`    | 取色器   | string，`#RRGGBB` | `#FFFFFF`                                               |
| `select`   | 下拉选择 | 选项的 `value`    | `default` 不在选项中时取第一项                          |
| `switch`   | 开关     | boolean           | 只有 `default: true` 才为开                             |
| `checkbox` | 复选/单选组 | 单选：选项的 `value` 或 `null`；多选：选项 `value` 数组 | 取 `default` 中有效值；单选无效时为 `null`，多选无效时为 `[]` |

### 选择控件（`checkbox`）

一组选项共用一种外观，单选与多选外观相同，适合让用户从固定选项里选一个或多个。

| 属性 | 说明 |
| --- | --- |
| `style` | 外观：`check`（缺省）对号勾选 / `circle` 圆形选择框 / `rounded` 圆角矩形选择框（与 `circle` 同结构，圆角更小）；整组统一 |
| `multiple` | 缺省 `false`（单选）；三种样式都可以设为 `true` 多选 |
| `options` | 必填，1–100 项；每项 `{ label, value }`、`{ label, value, exclusive: true }` 或标量（`label` 同 `value`）；`value` 只能是字符串、数字或布尔且不重复 |
| `exclusive`（选项内） | 设为 `true` 表示互斥项，仅多选生效：选中后只保留该项，其余选项置灰 |
| `min` / `max` | 最少/最多可选项数。多选缺省 `0` 与选项数，须满足 `0 ≤ min ≤ max ≤ 选项数`；单选 `min` 只能为 `0`/`1`（缺省 0，1 即必选），`max` 只能为 `1`（缺省 1） |
| `default` | 默认选中值：单选写选项 `value`，多选写数组；不存在的值会被忽略，多选默认值同样受 `exclusive` 与 `max` 约束 |

达到 `max` 后其余选项置灰；少于 `min` 时弹窗提示并阻止预览/生成。

---

## `generate(input)`

```js
export default {
  generate(input) {
    // input: { text, options, palette, plugin, storage }
  },
}
```

| 字段      | 类型   | 说明                                                                     |
| --------- | ------ | ------------------------------------------------------------------------ |
| `text`    | string | 从编辑器文本元素进入运行弹窗时为该元素文本，否则为空串；不trim，换行保留 |
| `options` | object | 一定包含 `fields` 的全部 `key`，值为当前表单值                           |
| `palette` | array  | 27项 `{ code, hex, name }`，见「palette」                                |
| `plugin`  | object | `{ id, version }`                                                        |
| `storage` | object | `get(key)` / `set(key, value)` / `remove(key)`，见「storage」            |

---

## 返回值

一次只能返回一种结果；同时返回多个时按 `text` → `elements` → `display` 取第一个。

| 返回                        | 类型     | 限制            | 行为                                                  |
| --------------------------- | -------- | --------------- | ----------------------------------------------------- |
| `{ text }`                  | string   | 非空，≤20000    | 替换目标文本元素，或追加一个文本元素；`\n` 按换行渲染 |
| `{ elements }`              | object[] | 1–100个顶层元素 | 替换目标元素，或整组追加到末尾                        |
| `{ display: { markdown } }` | string   | 非空，≤20000    | 只在运行弹窗展示，不写入元素条                        |

`generate` 抛出 `Error` 时，`message` 会显示在弹窗里，不会写入元素条；宿主没有字段级错误提示。

`display` 只在运行弹窗里渲染 Markdown：渲染时禁用原始 HTML，也没有点击、输入和剪贴板，插件无法提供按钮或「点一下复制」这类交互；一次运行也只能返回一种结果。

---

## 元素（rawtext）

`elements` 的每一项只能属于下面四种之一；一个对象里同时写了多个类型时，按 `translate` → `text` → `score` → `selector` 取第一个。

| 字段        | 规则                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| `text`      | 非空字符串，单个元素 ≤20000字；字符串里的 `\n` 按换行渲染                                              |
| `selector`  | 字符串以 `@` 开头即可，如 `@p`、`@e[type=pig,tag=foo]`；变量和方括号参数交给游戏解释，宿主不校验       |
| `score`     | `{ name, objective }`，`objective` 必填；`name` 写玩家名或选择器，缺省为 `@s`                          |
| `translate` | 非空字符串；`with` 可以是字符串数组，或 `{ rawtext: Element[] }`；键名与参数由语言文件决定，宿主不校验 |

`with.rawtext` 从顶层算起最多嵌套3层。元素上不认识的字段会被静默丢弃；元素没有 `color`、`bold` 这类样式字段，样式一律写 `§` 代码在字符串里。

---

## 样式码

颜色码见 `palette`；样式码是另一组字符，只改样式、不改颜色：

| 代码 | 效果           |
| ---- | -------------- |
| `§l` | 粗体           |
| `§o` | 斜体           |
| `§N` | 下划线         |
| `§M` | 删除线         |
| `§k` | 乱码           |
| `§r` | 重置颜色与样式 |

小写 `§m`、`§n` 是材料色（红石、铜），不是删除线和下划线；大写 `§M`/`§N` 是宿主预览的约定，基岩版客户端不保证渲染这两种样式。

---

## `palette`

`input.palette` 固定27项：16个标准色 + 11个材料色，形状为 `{ code, hex, name }`。

| 属性   | 说明                                          |
| ------ | --------------------------------------------- |
| `code` | 单字符，不带 `§`；放进字符串时写成 `§${code}` |
| `hex`  | `#RRGGBB`                                     |
| `name` | 中文颜色名                                    |

顺序固定，没有reset项；需要重置样式时在字符串里写 `§r`。

```js
const green = palette.find((color) => color.code === 'a')
return { text: `§${green.code}一段绿色文字` }
```

---

## `storage`

| 方法              | 说明                                     |
| ----------------- | ---------------------------------------- |
| `get(key)`        | 读值，不存在返回 `undefined`             |
| `set(key, value)` | 写值，值必须能被 `JSON.stringify` 序列化 |
| `remove(key)`     | 删除键                                   |

- `key` 规则与参数 `key` 相同，最长32位，不能使用 `__proto__`、`prototype`、`constructor`。
- 单个值序列化后 ≤32 KB；一次运行最多写100次。
- 写入在本次生成成功后生效；预览阶段不会落盘。
- 每个插件有独立的存储命名空间（按插件身份区分：本地导入用插件id，市场安装用 `作者uid/插件id`）；不同插件互不可见，具体键格式由宿主维护。
- 存储不可用时写入被静默忽略；卸载插件不会清除数据。
- 输入文本不是插件状态：每次运行都由编辑器带入，`storage` 和字段 `persist` 都不会保存它。

---

## 运行限制

- 每次运行新建一个与主站不同源的 sandbox iframe，插件代码在其中新建的 Worker 里执行；没有 DOM、Cookie、`localStorage`、`IndexedDB`、`CacheStorage` 或 Service Worker，也拿不到编辑器里的其它数据；CSP 禁止网络请求（`fetch`、XHR、`WebSocket`、动态 `import` 均不可用）。
- 单次运行5秒（含模块加载），超时终止。
- 输出上限：单个文本元素20000字；一次运行 text / elements / display 合计100000字；`elements` 最多100个；`translate` 的 `with` 参数最多100个、`with.rawtext` 递归展开最多1000个元素；返回值序列化后不超过1 MB。
- 可以用 `console.log` 调试，输出在浏览器控制台；每次运行都是新的Worker，不要依赖跨次运行的全局变量。
- 参数改动后约350ms自动重跑预览，上一轮未完成会被取消；预览最多渲染20000字，超出会省略预览（不影响生成）。

---

## 市场与版本

- 市场完整标识为 `作者uid/插件id`，不同作者可以使用相同的本地 `id`。
- 同一个 `作者uid/插件id` 只保留最新通过的版本；安装/更新时保留启用状态。
- `version` 必须递增，否则市场不会认为有新版本；版本号只按数字段逐位比较。
- `license: closed` 时已安装页的「下载插件包」置灰；`open` 等档位允许导出和修改。
- 只有zip包能带 `changelog`；市场检测到更新时展示「更新日志」入口。
- 提交入口在编辑器「已安装」卡片的「…」菜单里；提交需要登录账号并通过控制台审核，作者显示为提交账号的昵称（注销账号显示「已注销+uid」）。
