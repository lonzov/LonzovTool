# 元素：把玩家名和分数拼进去

到目前为止返回的都是 `{ text }`，它只能表达一段纯文本。一旦需要在文字中间插入玩家名、实体、计分板或者游戏翻译键，就要返回 `{ elements }`——一组rawtext元素。

这一篇还会处理颜色：取色器给的是 `#RRGGBB`，游戏里用的是 `§` 颜色码，需要转换一次。

## 颜色从哪来

`input.palette` 是宿主提供的29项颜色表，顺序固定为16个标准色加13个材料色与扩展色，每一项形如：

```js
{ code: 'a', hex: '#55FF55', name: '绿色' }
```

`code` 是放进 `§` 后面的单字符。标准色的代码和游戏一致；材料色与扩展色的代码分散在 `g`–`w` 区间，具体以 `palette` 为准，不要自己硬编码颜色表。

把十六进制颜色换成最接近的 `§` 代码，只需要几行：

```js
function toRgb(hex) {
  const value = String(hex || '').replace('#', '')
  const number = parseInt(value, 16)
  if (isNaN(number)) return [255, 255, 255]
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255]
}

function nearestColor(palette, hex) {
  const target = toRgb(hex)
  let best = palette[0]
  let bestDistance = Infinity
  for (const color of palette) {
    const [r, g, b] = toRgb(color.hex)
    const distance = (r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = color
    }
  }
  return best
}
```

## 返回元素

把上一篇的插件改成元素版：

```js
/* @plugin
{
  "id": "hello.world",
  "name": "Hello World",
  "version": "1.2.0",
  "apiVersion": 1,
  "description": "把问候、玩家名和计分板拼成一条消息。",
  "fields": [
    { "key": "name", "type": "text", "label": "称呼", "default": "世界" },
    { "key": "color", "type": "color", "label": "颜色", "default": "#55FF55" },
    { "key": "exclaims", "type": "number", "label": "感叹号数量", "default": 1, "min": 0, "max": 5 },
    { "key": "showScore", "type": "switch", "label": "附带金币", "default": true }
  ]
}
*/

function toRgb(hex) {
  const value = String(hex || '').replace('#', '')
  const number = parseInt(value, 16)
  if (isNaN(number)) return [255, 255, 255]
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255]
}

function nearestColor(palette, hex) {
  const target = toRgb(hex)
  let best = palette[0]
  let bestDistance = Infinity
  for (const color of palette) {
    const [r, g, b] = toRgb(color.hex)
    const distance = (r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = color
    }
  }
  return best
}

export default {
  generate({ options, palette }) {
    const code = nearestColor(palette, options.color).code
    const count = Math.max(0, Math.min(5, Math.floor(Number(options.exclaims) || 0)))
    const elements = [
      { text: `§${code}Hello, ` },
      { selector: '@p' },
      { text: `，这是给你的问候${'!'.repeat(count)}` },
    ]
    if (options.showScore) {
      elements.push({ text: ' §7| 金币：' }, { score: { name: '@p', objective: 'coin' } })
    }
    return { elements }
  },
}
```

运行后看到的是一条完整的消息：「Hello, 玩家名，这是给你的问候! | 金币：…」。其中玩家名和分数不是字符串，而是由游戏在发送时解析的元素。

## 四种元素

数组里每一个对象代表一个元素，按顺序拼接。元素只有四种基本类型：

| 字段        | 含义     | 规则                                                                                                                 |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `text`      | 普通文本 | 不能是空串，单个元素最多20000字；字符串里的 `\n` 按换行渲染                                                          |
| `selector`  | 选择器   | 字符串以 `@` 开头即可，如 `@p`、`@e[type=pig,tag=foo]`；写法按目标游戏版本，变量和方括号参数交给游戏解释，宿主不校验 |
| `score`     | 计分板   | `objective` 必填，`name` 可写玩家名或选择器，省略时是 `@s`                                                           |
| `translate` | 翻译键   | 非空；`with` 传参数，可以是字符串数组或 `{ rawtext: [...] }`                                                         |

一个对象里同时写了多个类型时，按 `translate` → `text` → `score` → `selector` 的优先级取第一个；元素上不认识的字段会被静默丢弃。

样式没有单独的字段，仍然写在字符串里：`{ text: '§c红色' }`。元素对象上的 `color`、`bold`、`extra` 这类属性不生效。要给选择器或分数上色，就在相邻的文本元素里写 `§` 代码，因为它们最终是拼在一起的一条消息。

嵌套的 `with.rawtext` 可以继续放元素，从顶层算起最多3层：

```js
{ translate: 'chat.type.text', with: { rawtext: [{ selector: '@p' }, { text: '你好' }] } }
```

翻译键是否存在、占位符数量和参数是否匹配，宿主都不校验，需要插件自己保证。

---

## 格式化代码

**格式化代码（Formatting code）**，又称**颜色代码（Color code）**，能为文本提供样式信息。  
在Minecraft中，可使用分节符号（`§`）更改文字样式（如颜色、粗体、斜体和下横线等）。

> \*以上引用自Minecraft中文wiki，授权 [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)，[查看原文↗](https://zh.minecraft.wiki/w/%E6%A0%BC%E5%BC%8F%E5%8C%96%E4%BB%A3%E7%A0%81)

### 数字颜色

| 代码 | 颜色 | 色值      |
| ---- | ---- | --------- |
| `§0` | 黑   | `#000000` |
| `§1` | 深蓝 | `#0000AA` |
| `§2` | 绿   | `#00AA00` |
| `§3` | 青   | `#00AAAA` |
| `§4` | 深红 | `#AA0000` |
| `§5` | 紫   | `#AA00AA` |
| `§6` | 橙   | `#FFAA00` |
| `§7` | 灰   | `#AAAAAA` |
| `§8` | 深灰 | `#555555` |
| `§9` | 亮蓝 | `#5555FF` |

### 字母颜色

| 代码 | 颜色     | 色值      | 支持             |
| ---- | -------- | --------- | ---------------- |
| `§a` | 浅绿     | `#55FF55` |                  |
| `§b` | 亮青     | `#55FFFF` |                  |
| `§c` | 亮红     | `#FF5555` |                  |
| `§d` | 粉红     | `#FF55FF` |                  |
| `§e` | 黄       | `#FFFF55` |                  |
| `§f` | 白       | `#FFFFFF` |                  |
| `§g` | 金币     | `#DDD605` | 仅基岩版         |
| `§h` | 石英     | `#E3D4D1` | 仅基岩版1.20.0+  |
| `§i` | 铁       | `#CECACA` | 仅基岩版1.20.0+  |
| `§j` | 下界合金 | `#443A3B` | 仅基岩版1.20.0+  |
| `§m` | 红石     | `#971607` | 仅基岩版1.20.0+  |
| `§n` | 铜       | `#B4684D` | 仅基岩版1.20.0+  |
| `§p` | 金       | `#DEB12D` | 仅基岩版1.20.0+  |
| `§q` | 绿宝石   | `#47A036` | 仅基岩版1.20.0+  |
| `§s` | 钻石     | `#2CBAA8` | 仅基岩版1.20.0+  |
| `§t` | 青金石   | `#21497B` | 仅基岩版1.20.0+  |
| `§u` | 紫水晶   | `#9A5CC6` | 仅基岩版1.20.0+  |
| `§v` | 树脂     | `#EB7114` | 仅基岩版1.21.50+ |
| `§w` | 多人游戏 | `#8CB3FF` | 仅基岩版26.30+   |

### 其它效果

| 代码 | 效果                                           | 支持 |
| ---- | ---------------------------------------------- | ---- |
| `§k` | 随机字符（Mojangles）；其它字体下显示为 `....` |      |
| `§l` | 加粗                                           |      |
| `§o` | 斜体                                           |      |
| `§r` | 重置（清除之前的所有格式化代码效果）           |      |

基岩版能用的文本样式只有加粗 `§l` 和斜体 `§o`；`§k` 是随机字符效果，`§r` 重置颜色与样式。`§m`、`§n` 是材料色（红石、铜），不是删除线或下划线。下划线和删除线是 Java 版特性，基岩版不支持，不要写 `§N` 这类不存在的代码。

---

## 翻译键的条件参数

`translate` 的键名、占位符数量和参数顺序都由目标客户端的语言文件决定，宿主只透传、不校验。基岩版常用下面这个写法做条件文本：

```js
{ translate: '%%2', with: { rawtext: [
  { selector: '@s[scores={雪球菜单=1}]' },
  { text: '   §6' },
  { text: '   §e' },
] } }
```

`%%2` 表示取参数列表里的第2项（`%%` 是转义，`2` 是序号）。`with.rawtext` 里求不出值的元素（未命中的 `selector`、`score`）不占参数槽，后面的参数整体前移：所以分数命中时第2项是 `§6` 那段，未命中时第2项变成 `§e` 那段。这两段彩色空格就是普通文本元素，不是特殊占位符。该写法依赖基岩版的参数编号规则，宿主不校验，换客户端或资源包前先试一次。

:::note[限制]
一次最多返回100个顶层元素，嵌套里的元素不单独计数。文本元素不能为空串这一点常被忽略——拼接时如果某个值可能为空，先判断再push。
:::

---

## 改一改

- 用取色器参数给整条消息换色，观察 `§` 代码跟着变。
- 把「问候」换成一个 `translate` 元素，例如 `chat.type.text`。
- 加一个「目标」下拉，让选择器在 `@p`、`@a`、`@s` 之间切换。

下一篇换一种产物：只展示内容，不写进元素条。
