/*
 *  Copyright © 2020. Spectrollay
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * 适配修改：导出为 ES module；新增 parseMinecraftTextToHtml 与 parseMinecraftTextToHtmlWithState
 * 两个返回 HTML 字符串的入口，后者额外带出结尾样式状态（finalState），供跨元素串联 § 样式继承；
 * 按基岩版渲染去掉 Java 的逐字描边。
 */

// 颜色代码映射
const colorMap = {
    '0': '#000000', '1': '#0000AA', '2': '#00AA00', '3': '#00AAAA',
    '4': '#AA0000', '5': '#AA00AA', '6': '#FFAA00', '7': '#AAAAAA',
    '8': '#555555', '9': '#5555FF', 'a': '#55FF55', 'b': '#55FFFF',
    'c': '#FF5555', 'd': '#FF55FF', 'e': '#FFFF55', 'f': '#FFFFFF',
    'g': '#DDD605', 'h': '#E3D4D1', 'i': '#CECACA', 'j': '#443A3B',
    'm': '#971607', 'n': '#B4684D', 'p': '#DEB12D', 'q': '#47A036',
    's': '#2CBAA8', 't': '#21497B', 'u': '#9A5CC6', 'v': '#EB7114',
    'w': '#8CB3FF'
}

// 基岩版的样式代码只有加粗、斜体和随机字符；下划线、删除线是 Java 版独有，m/n 在基岩版是颜色码
const styleMap = {
    'l': 'font-weight: bold;',
    'o': 'font-style: italic;',
}

// MC Game 只有常规字重，浏览器合成粗体不会改变步进；基岩版粗体按每字符（含空格）额外加 1 个游戏像素
const BOLD_ADVANCE_EM = '0.0625em'

// §k 随机字符池：按游戏字体的真实步进（基准像素）分组，同组互换不会改变行宽
const charPools = {
    'charWidth3': "!'|",
    'charWidth4': ",.:;",
    'charWidth5': "()[]`{}",
    'charWidth7': "\"1<>Ifijlt",
    'charWidth8': "#-/023456789=?@ABCDEFGHKLMNOPRSUWXZ\\^abcdeghknopqrsuvxyz",
    'charWidth9': "$%&*+JQTVY_mw~"
}

// 构建字符 => 宽度类名映射表
const charToWidthClassMap = Object.fromEntries(
    Object.entries(charPools).flatMap(([cls, chars]) => chars.split('').map(c => [c, cls]))
)

const fallbackCharWidthMap = {}

// 统计各宽度组权重
function calculateWidthGroupWeights() {
    const total = Object.values(charPools).reduce((sum, pool) => sum + pool.length, 0)
    return Object.fromEntries(Object.entries(charPools).map(([group, pool]) => [group, pool.length / total]))
}

// 按权重随机选择一个宽度组
function selectWidthGroupByWeight(weights) {
    const rand = Math.random()
    let cumulativeWeight = 0
    for (const [group, weight] of Object.entries(weights)) {
        cumulativeWeight += weight
        if (rand <= cumulativeWeight) return group
    }
    return Object.entries(weights).reduce((a, b) => a[1] > b[1] ? a : b)[0]
}

// 获取字符宽度组（未知字符随机选并缓存）
function getCharWidthClass(c) {
    if (charToWidthClassMap[c]) return charToWidthClassMap[c]
    if (fallbackCharWidthMap[c]) return fallbackCharWidthMap[c]
    const weights = calculateWidthGroupWeights()
    const randomWidth = selectWidthGroupByWeight(weights)
    fallbackCharWidthMap[c] = randomWidth
    return randomWidth
}

// 获取与宽度相近的随机字符（用于 §k 乱码）
function getRandomChar(baseChar) {
    const widthClass = getCharWidthClass(baseChar)
    const pool = charPools[widthClass] || charPools['charWidth8']
    return pool[Math.floor(Math.random() * pool.length)] || ' '
}

/**
 * 核心：将带有 § 代码的字符串解析为 DOM 元素树
 * @param {string} text - 含 § 格式化代码的文本
 * @param {string} defaultColor - 默认颜色（CSS color 值）
 * @param {object|null} initialState - 初始样式状态（用于跨元素继承）
 * @returns {HTMLSpanElement} 返回的 DOM 元素附带 _finalState 属性
 */
export function parseMinecraftText(text, defaultColor = '#FFFFFF', initialState = null) {
    const container = document.createElement('span')
    let currentColor, currentStyles, obfuscated, currentHex, bold

    if (initialState) {
        currentColor = initialState.currentColor
        currentStyles = initialState.currentStyles
        obfuscated = initialState.obfuscated
        currentHex = initialState.currentHex || defaultColor
        bold = Boolean(initialState.bold)
    } else {
        currentColor = `color: ${defaultColor};`
        currentStyles = ''
        obfuscated = false
        currentHex = defaultColor
        bold = false
    }

    for (let i = 0; i < text.length; i++) {
        if (text[i] === '§' && i + 1 < text.length) {
            const code = text[++i]
            if (colorMap[code]) {
                const hex = colorMap[code]
                currentColor = `color: ${hex};`
                currentHex = hex
                // 颜色样式只覆盖颜色，不重置非颜色样式（§l/§o/§k），让样式可以被继承
            } else if (styleMap[code]) {
                currentStyles += styleMap[code]
                if (code === 'l') bold = true
            } else if (code === 'r') {
                currentColor = `color: ${defaultColor};`
                currentStyles = ''
                obfuscated = false
                currentHex = defaultColor
                bold = false
            } else if (code === 'k') {
                obfuscated = true
            }
            continue
        }

        // 换行：输出 <br>，样式状态保持不变（继承到下一行）
        if (text[i] === '\n') {
            const br = document.createElement('br')
            container.appendChild(br)
            continue
        }

        // 空格用 &nbsp;
        if (text[i] === ' ') {
            const spaceSpan = document.createElement('span')
            spaceSpan.textContent = ' '
            if (bold) spaceSpan.style.marginRight = BOLD_ADVANCE_EM
            container.appendChild(spaceSpan)
            continue
        }

        const outerSpan = document.createElement('span')
        const innerSpan = document.createElement('span')

        outerSpan.style.cssText = 'display: inline-block;'
        if (bold) outerSpan.style.marginRight = BOLD_ADVANCE_EM
        innerSpan.style.cssText = currentColor + currentStyles

        if (obfuscated) {
            const widthClass = getCharWidthClass(text[i])
            outerSpan.classList.add('randomChar', widthClass)
            outerSpan.dataset.char = text[i]
            innerSpan.textContent = getRandomChar(text[i])
        } else {
            innerSpan.textContent = text[i]
        }

        outerSpan.appendChild(innerSpan)
        container.appendChild(outerSpan)
    }

    // 将最终状态挂到 DOM 元素上，供调用方获取
    container._finalState = { currentColor, currentStyles, obfuscated, currentHex, bold }
    return container
}

/**
 * 与 parseMinecraftText 相同，但返回 HTML 字符串（供 v-html 使用）
 * @param {string} text
 * @param {string} defaultColor
 * @param {object|null} initialState - 初始样式状态
 * @returns {string}
 */
export function parseMinecraftTextToHtml(text, defaultColor = '#FFFFFF', initialState = null) {
    const el = parseMinecraftText(text, defaultColor, initialState)
    return el.innerHTML
}

/**
 * 返回 { html, finalState }，用于跨元素样式继承
 * @param {string} text
 * @param {string} defaultColor
 * @param {object|null} initialState
 * @returns {{ html: string, finalState: object }}
 */
export function parseMinecraftTextToHtmlWithState(text, defaultColor = '#FFFFFF', initialState = null) {
    const el = parseMinecraftText(text, defaultColor, initialState)
    return { html: el.innerHTML, finalState: el._finalState }
}

// 每 30ms 更新乱码字符
let _obfuscateTimer = null
export function startObfuscateTimer() {
    if (_obfuscateTimer) return
    _obfuscateTimer = setInterval(() => {
        document.querySelectorAll('.randomChar').forEach(element => {
            const baseChar = element.dataset.char || 'a'
            if (element.firstChild && element.firstChild.nodeName === 'SPAN') {
                element.firstChild.textContent = getRandomChar(baseChar)
            }
        })
    }, 30)
}

export function stopObfuscateTimer() {
    clearInterval(_obfuscateTimer)
    _obfuscateTimer = null
}
