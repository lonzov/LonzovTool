import { lightTokens, darkTokens, staticTokens } from './tokens.js'

/**
 * 语义 token → Naive UI 真实主题变量名的映射。
 *
 * 两条硬约束（写错不会报错，会被静默忽略，只能在调色板页用真实组件看出来）：
 *   1. 变量名必须是 naive-ui 里真实存在的 —— 例如 Menu 没有 itemTextColorPressed，
 *      Divider 没有 dividerColor，common 没有 neutralModal。
 *   2. peer 组件必须写在 peers 下 —— NModal 的卡片是 { peers: { Card: … } }，
 *      写成 { Card: … } 无效。
 *
 * 这里用 var(--token) 书写，再由 materialize() 按主题展开成具体值 —— 之所以不能
 * 直接把 var() 交给 Naive，是因为它对颜色做运算（seemly 的 composite/rgba 解析），
 * 遇到 var() 会抛 "[seemly/rgba]: Invalid color value"。圆角类变量例外，见 materialize。
 */
const baseOverrides = {
  common: {
    bodyColor: 'var(--background)',
    cardColor: 'var(--card)',
    modalColor: 'var(--card)',
    popoverColor: 'var(--popover)',
    tableColor: 'var(--card)',
    tableHeaderColor: 'var(--muted)',
    inputColor: 'var(--input-background)',
    inputColorDisabled: 'var(--muted)',
    actionColor: 'var(--muted)',
    tabColor: 'var(--muted)',
    tagColor: 'var(--muted)',
    codeColor: 'var(--muted)',

    textColorBase: 'var(--foreground)',
    textColor1: 'var(--foreground)',
    textColor2: 'var(--muted-foreground)',
    textColor3: 'var(--subtle-foreground)',
    textColorDisabled: 'var(--disabled-foreground)',
    placeholderColor: 'var(--subtle-foreground)',
    placeholderColorDisabled: 'var(--disabled-foreground)',

    iconColor: 'var(--muted-foreground)',
    iconColorHover: 'var(--foreground)',
    iconColorPressed: 'var(--foreground)',
    iconColorDisabled: 'var(--disabled-foreground)',
    closeIconColor: 'var(--muted-foreground)',
    closeIconColorHover: 'var(--foreground)',
    closeIconColorPressed: 'var(--foreground)',
    closeColorHover: 'var(--accent)',
    closeColorPressed: 'var(--accent)',
    clearColor: 'var(--subtle-foreground)',
    clearColorHover: 'var(--muted-foreground)',
    clearColorPressed: 'var(--foreground)',

    borderColor: 'var(--border)',
    dividerColor: 'var(--border)',
    hoverColor: 'var(--accent)',
    pressedColor: 'var(--accent)',
    railColor: 'var(--border)',
    progressRailColor: 'var(--border)',
    scrollbarColor: 'var(--scrollbar)',
    scrollbarColorHover: 'var(--scrollbar-hover)',

    // 项目没有主题色，primary 承担的是"反色强调"：静止为二级文字色，交互时收敛到一级文字色
    primaryColor: 'var(--muted-foreground)',
    primaryColorHover: 'var(--foreground)',
    primaryColorPressed: 'var(--foreground)',
    primaryColorSuppl: 'var(--foreground)',

    // quaternary / tertiary / secondary 按钮的 hover / pressed 底色走这三个，
    // Naive 的默认值是带蓝调的自定义 rgba，不随我们的叠层体系走
    buttonColor2: 'var(--accent)',
    buttonColor2Hover: 'var(--accent)',
    buttonColor2Pressed: 'var(--ripple)',
    warningColor: 'var(--warning)',
    warningColorHover: 'var(--warning)',
    warningColorPressed: 'var(--warning)',
    warningColorSuppl: 'var(--warning)',
    successColor: 'var(--success)',
    successColorHover: 'var(--success)',
    successColorPressed: 'var(--success)',
    successColorSuppl: 'var(--success)',
    invertedColor: 'var(--primary)',

    borderRadius: 'var(--radius-sm)',
    borderRadiusSmall: 'var(--radius-xs)',

    boxShadow1: 'var(--shadow-sm)',
    boxShadow2: 'var(--shadow-md)',
    boxShadow3: 'var(--shadow-popover)',
  },

  Layout: {
    color: 'var(--background)',
    textColor: 'var(--foreground)',
    siderColor: 'var(--background)',
    headerColor: 'var(--background)',
    footerColor: 'var(--background)',
    siderBorderColor: 'var(--border-strong)',
    headerBorderColor: 'var(--border)',
    footerBorderColor: 'var(--border)',
  },

  Menu: {
    color: 'transparent',
    groupTextColor: 'var(--subtle-foreground)',
    itemTextColor: 'var(--muted-foreground)',
    itemTextColorHover: 'var(--foreground)',
    itemTextColorActive: 'var(--foreground)',
    itemTextColorActiveHover: 'var(--foreground)',
    itemTextColorChildActive: 'var(--foreground)',
    itemTextColorChildActiveHover: 'var(--foreground)',
    itemIconColor: 'var(--muted-foreground)',
    itemIconColorHover: 'var(--foreground)',
    itemIconColorActive: 'var(--foreground)',
    itemIconColorActiveHover: 'var(--foreground)',
    itemIconColorChildActive: 'var(--foreground)',
    itemIconColorChildActiveHover: 'var(--foreground)',
    itemIconColorCollapsed: 'var(--muted-foreground)',
    arrowColor: 'var(--muted-foreground)',
    arrowColorHover: 'var(--foreground)',
    arrowColorActive: 'var(--foreground)',
    arrowColorActiveHover: 'var(--foreground)',
    arrowColorChildActive: 'var(--foreground)',
    arrowColorChildActiveHover: 'var(--foreground)',
    itemColorHover: 'var(--accent)',
    itemColorActive: 'var(--accent)',
    itemColorActiveHover: 'var(--accent)',
    itemColorActiveCollapsed: 'var(--accent)',
    dividerColor: 'var(--border)',
    borderRadius: 'var(--radius-xs)',
    itemHeight: '40px',
    // 没有 itemPadding 这个变量，item 内边距在 Naive 里是写死的
  },

  Card: {
    color: 'var(--card)',
    colorModal: 'var(--card)',
    colorPopover: 'var(--popover)',
    colorEmbedded: 'var(--muted)',
    colorEmbeddedModal: 'var(--muted)',
    colorEmbeddedPopover: 'var(--muted)',
    textColor: 'var(--foreground)',
    titleTextColor: 'var(--foreground)',
    borderColor: 'var(--border)',
    actionColor: 'var(--muted)',
    closeColorHover: 'var(--accent)',
    closeColorPressed: 'var(--accent)',
    closeIconColor: 'var(--muted-foreground)',
    closeIconColorHover: 'var(--foreground)',
    closeIconColorPressed: 'var(--foreground)',
    borderRadius: 'var(--radius-md)',
    boxShadow: 'var(--shadow-md)',
  },

  Modal: {
    color: 'var(--card)',
    textColor: 'var(--foreground)',
    boxShadow: 'var(--shadow-popover)',
  },

  Drawer: {
    color: 'var(--background)',
    textColor: 'var(--foreground)',
    titleTextColor: 'var(--foreground)',
    closeIconColor: 'var(--muted-foreground)',
    closeIconColorHover: 'var(--foreground)',
    closeIconColorPressed: 'var(--foreground)',
    closeColorHover: 'var(--accent)',
    closeColorPressed: 'var(--accent)',
    closeBorderRadius: 'var(--radius-xs)',
    boxShadow: 'var(--shadow-drawer)',
  },

  Button: {
    textColor: 'var(--foreground)',
    textColorHover: 'var(--foreground)',
    textColorPressed: 'var(--foreground)',
    textColorFocus: 'var(--foreground)',
    textColorDisabled: 'var(--disabled-foreground)',
    color: 'var(--card)',
    colorHover: 'var(--muted)',
    colorPressed: 'var(--muted)',
    colorFocus: 'var(--muted)',
    colorDisabled: 'var(--muted)',
    border: '1px solid var(--border)',
    borderHover: '1px solid var(--muted-foreground)',
    borderPressed: '1px solid var(--foreground)',
    borderFocus: '1px solid var(--foreground)',
    borderDisabled: '1px solid var(--border)',
    // Button 的 cssr 里没有 box-shadow 声明，focus 只靠 borderFocus 表达

    // 点按涟漪。默认取 primaryColor，比项目的 --ripple 重一个量级
    rippleColor: 'var(--ripple)',
    rippleColorPrimary: 'var(--ripple)',

    // primary 类型跟 AppButton 的主操作同观感：实心 --primary。
    // 日期面板的确认按钮仍在 DatePicker.peers.Button 里保留原来的灰阶映射；
    // Naive 没有透明度变量，气泡确认 hover 的 85% 写在 main.css。
    colorPrimary: 'var(--primary)',
    colorHoverPrimary: 'var(--primary)',
    colorPressedPrimary: 'var(--primary)',
    colorFocusPrimary: 'var(--primary)',
    textColorPrimary: 'var(--primary-foreground)',
    textColorHoverPrimary: 'var(--primary-foreground)',
    textColorPressedPrimary: 'var(--primary-foreground)',
    textColorFocusPrimary: 'var(--primary-foreground)',
    borderPrimary: '1px solid transparent',
    borderHoverPrimary: '1px solid transparent',
    borderPressedPrimary: '1px solid transparent',
    borderFocusPrimary: '1px solid transparent',

    borderRadiusTiny: 'var(--radius-xs)',
    borderRadiusSmall: 'var(--radius-xs)',
    borderRadiusMedium: 'var(--radius-sm)',
    borderRadiusLarge: 'var(--radius-sm)',
  },

  Input: {
    color: 'var(--input-background)',
    colorDisabled: 'var(--muted)',
    colorFocus: 'var(--input-background)',
    textColor: 'var(--foreground)',
    textColorDisabled: 'var(--disabled-foreground)',
    placeholderColor: 'var(--subtle-foreground)',
    placeholderColorDisabled: 'var(--disabled-foreground)',
    caretColor: 'var(--foreground)',
    border: '1px solid var(--input)',
    borderHover: '1px solid var(--muted-foreground)',
    borderFocus: '1px solid var(--foreground)',
    borderDisabled: '1px solid var(--border)',
    boxShadowFocus: '0 0 0 2px var(--ring)',
    clearColor: 'var(--subtle-foreground)',
    clearColorHover: 'var(--muted-foreground)',
    clearColorPressed: 'var(--foreground)',
    iconColor: 'var(--subtle-foreground)',
    iconColorHover: 'var(--muted-foreground)',
    iconColorPressed: 'var(--foreground)',
    countTextColor: 'var(--subtle-foreground)',
    suffixTextColor: 'var(--muted-foreground)',
    loadingColor: 'var(--muted-foreground)',
    borderRadius: 'var(--radius-sm)',
  },

  Select: {
    menuBoxShadow: 'var(--shadow-popover)',
    peers: {
      InternalSelection: {
        color: 'var(--input-background)',
        colorDisabled: 'var(--muted)',
        colorActive: 'var(--input-background)',
        textColor: 'var(--foreground)',
        textColorDisabled: 'var(--disabled-foreground)',
        placeholderColor: 'var(--subtle-foreground)',
        placeholderColorDisabled: 'var(--disabled-foreground)',
        caretColor: 'var(--foreground)',
        arrowColor: 'var(--subtle-foreground)',
        arrowColorDisabled: 'var(--disabled-foreground)',
        border: '1px solid var(--input)',
        borderHover: '1px solid var(--muted-foreground)',
        borderActive: '1px solid var(--foreground)',
        borderFocus: '1px solid var(--foreground)',
        boxShadowActive: '0 0 0 2px var(--ring)',
        boxShadowFocus: '0 0 0 2px var(--ring)',
        clearColor: 'var(--subtle-foreground)',
        clearColorHover: 'var(--muted-foreground)',
        clearColorPressed: 'var(--foreground)',
        loadingColor: 'var(--muted-foreground)',
        borderRadius: 'var(--radius-sm)',
      },
      InternalSelectMenu: {
        color: 'var(--popover-glass)',
        optionTextColor: 'var(--foreground)',
        optionTextColorActive: 'var(--foreground)',
        optionTextColorPressed: 'var(--foreground)',
        optionTextColorDisabled: 'var(--disabled-foreground)',
        optionCheckColor: 'var(--foreground)',
        optionColorPending: 'var(--accent)',
        optionColorActive: 'var(--accent)',
        optionColorActivePending: 'var(--accent)',
        groupHeaderTextColor: 'var(--subtle-foreground)',
        actionDividerColor: 'var(--border)',
        actionTextColor: 'var(--muted-foreground)',
        loadingColor: 'var(--muted-foreground)',
        borderRadius: 'var(--radius-md)',
      },
    },
  },

  Cascader: {
    menuColor: 'var(--popover-glass)',
    menuDividerColor: 'var(--border)',
    menuBorderRadius: 'var(--radius-md)',
    menuBoxShadow: 'var(--shadow-popover)',
    optionArrowColor: 'var(--subtle-foreground)',
    loadingColor: 'var(--muted-foreground)',
    // Cascader 的选项列表不走 InternalSelectMenu，用的是自己这几个变量，
    // 默认取 textColor2 / primaryColor —— 而我们的 primaryColor 与 textColor2 同值，
    // 不显式覆盖的话当前路径项会和未选项完全同色，选中态消失。
    optionTextColor: 'var(--foreground)',
    optionTextColorActive: 'var(--foreground)',
    optionCheckMarkColor: 'var(--foreground)',
    peers: {
      InternalSelection: {
        color: 'var(--input-background)',
        colorDisabled: 'var(--muted)',
        textColor: 'var(--foreground)',
        placeholderColor: 'var(--subtle-foreground)',
        caretColor: 'var(--foreground)',
        arrowColor: 'var(--subtle-foreground)',
        border: '1px solid var(--input)',
        borderHover: '1px solid var(--muted-foreground)',
        borderActive: '1px solid var(--foreground)',
        borderFocus: '1px solid var(--foreground)',
        boxShadowActive: '0 0 0 2px var(--ring)',
        boxShadowFocus: '0 0 0 2px var(--ring)',
        loadingColor: 'var(--muted-foreground)',
        borderRadius: 'var(--radius-sm)',
      },
      InternalSelectMenu: {
        color: 'var(--popover-glass)',
        optionTextColor: 'var(--foreground)',
        optionTextColorActive: 'var(--foreground)',
        optionTextColorPressed: 'var(--foreground)',
        optionTextColorDisabled: 'var(--disabled-foreground)',
        optionCheckColor: 'var(--foreground)',
        optionColorPending: 'var(--accent)',
        optionColorActive: 'var(--accent)',
        optionColorActivePending: 'var(--accent)',
        groupHeaderTextColor: 'var(--subtle-foreground)',
        actionDividerColor: 'var(--border)',
        loadingColor: 'var(--muted-foreground)',
        borderRadius: 'var(--radius-md)',
      },
    },
  },

  /* 下拉/选择/级联菜单走半透明底色，配合 main.css 里的 backdrop-filter 做毛玻璃；
     Tooltip、Popover 与日期面板仍是实色 --popover，不受影响。 */
  Dropdown: {
    color: 'var(--popover-glass)',
    optionTextColor: 'var(--foreground)',
    optionTextColorHover: 'var(--foreground)',
    optionTextColorActive: 'var(--foreground)',
    optionTextColorChildActive: 'var(--foreground)',
    optionColorHover: 'var(--accent)',
    optionColorActive: 'var(--accent)',
    groupHeaderTextColor: 'var(--subtle-foreground)',
    dividerColor: 'var(--border)',
    prefixColor: 'var(--subtle-foreground)',
    suffixColor: 'var(--subtle-foreground)',
    borderRadius: 'var(--radius-md)',
  },

  Popover: {
    color: 'var(--popover)',
    textColor: 'var(--foreground)',
    dividerColor: 'var(--border)',
    boxShadow: 'var(--shadow-popover)',
    borderRadius: 'var(--radius-md)',
  },

  /* Popconfirm 的气泡直接承载按钮，与下拉菜单同属"小浮层 + 可点操作"，底色并入
     --popover-glass 的毛玻璃族（模糊在 main.css）；文字、分割线、圆角沿用上面的 Popover 映射。
     气泡由组件内部的 NPopover 绘制，颜色变量取自 Popover 主题，只能通过 peers.Popover
     覆盖 —— 写在 Popconfirm 自身不参与气泡渲染。
     描边同样只能在这里表达：气泡没有对应的边框主题变量，用 1px 内阴影代替，这样它和底色
     一样跟随所在 NConfigProvider 的深浅主题取值。
     气泡里的操作按钮是 Naive 内部按钮，配色走 Button 主题的 primary 分组，
     圆角与 hover 透明度在 main.css 的「气泡确认的操作按钮」。 */
  Popconfirm: {
    peers: {
      Popover: {
        color: 'var(--popover-glass)',
        boxShadow: 'inset 0 0 0 1px var(--popover-glass-border), var(--shadow-popover)',
      },
    },
  },

  /* 日期面板的选中态：默认取 primaryColor 作底色、popoverColor 作文字色，
     而本项目的 primary 是灰阶强调色，落在日历上就是灰底白字，与其它组件
     "叠层底 + 前景色文字" 的选中态不一致。触发器是内嵌的 NInput，
     它取的是 DatePicker 自己的 peers.Input，不继承全局 Input 那一份。 */
  DatePicker: {
    itemColorActive: 'var(--accent)',
    itemColorIncluded: 'var(--accent)',
    itemTextColorActive: 'var(--foreground)',
    itemTextColorCurrent: 'var(--foreground)',
    itemBorderRadius: 'var(--radius-sm)',
    panelBorderRadius: 'var(--radius-md)',
    panelBoxShadow: 'var(--shadow-popover)',
    panelHeaderDividerColor: 'var(--border)',
    calendarDaysDividerColor: 'var(--border)',
    calendarDividerColor: 'var(--border)',
    panelActionDividerColor: 'var(--border)',
    scrollItemBorderRadius: 'var(--radius-sm)',
    iconColor: 'var(--subtle-foreground)',
    iconColorDisabled: 'var(--disabled-foreground)',
    peers: {
      // 面板里的确认是面板自己的收尾动作，不是页面主操作，沿用原来的灰阶映射，
      // 不跟随 Button 主题改成的实心主操作样式
      Button: {
        colorPrimary: 'var(--muted-foreground)',
        colorHoverPrimary: 'var(--foreground)',
        colorPressedPrimary: 'var(--foreground)',
        colorFocusPrimary: 'var(--foreground)',
      },
      Input: {
        color: 'var(--input-background)',
        colorFocus: 'var(--input-background)',
        textColor: 'var(--foreground)',
        placeholderColor: 'var(--subtle-foreground)',
        caretColor: 'var(--foreground)',
        border: '1px solid var(--input)',
        borderHover: '1px solid var(--muted-foreground)',
        borderFocus: '1px solid var(--foreground)',
        boxShadowFocus: '0 0 0 2px var(--ring)',
        iconColor: 'var(--subtle-foreground)',
        iconColorHover: 'var(--muted-foreground)',
        clearColor: 'var(--subtle-foreground)',
        borderRadius: 'var(--radius-sm)',
      },
    },
  },

  /* 全站统一反色气泡。
     Tooltip 自己没有样式表，气泡整个交给 NPopover 渲染，并把自己的 self 当
     builtinThemeOverrides 传下去 —— 而 builtin 在同名合并里优先级最低，会被全局的
     Popover 块整个打掉。所以颜色必须写在 peers.Popover 里，写在 Tooltip 这一层是白费。 */
  Tooltip: {
    peers: {
      Popover: {
        color: 'var(--primary)',
        textColor: 'var(--primary-foreground)',
        boxShadow: 'var(--shadow-md)',
        borderRadius: 'var(--radius-sm)',
      },
    },
  },

  Scrollbar: {
    color: 'var(--scrollbar)',
    colorHover: 'var(--scrollbar-hover)',
  },

  Checkbox: {
    color: 'var(--card)',
    colorChecked: 'var(--primary)',
    colorDisabled: 'var(--muted)',
    colorDisabledChecked: 'var(--muted)',
    textColor: 'var(--foreground)',
    textColorDisabled: 'var(--disabled-foreground)',
    checkMarkColor: 'var(--primary-foreground)',
    checkMarkColorDisabled: 'var(--disabled-foreground)',
    checkMarkColorDisabledChecked: 'var(--disabled-foreground)',
    border: '1px solid var(--input)',
    borderChecked: '1px solid var(--primary)',
    borderFocus: '1px solid var(--foreground)',
    borderDisabled: '1px solid var(--border)',
    borderDisabledChecked: '1px solid var(--border)',
    boxShadowFocus: '0 0 0 2px var(--ring)',
    borderRadius: 'var(--radius-xs)',
  },

  Switch: {
    railColor: 'var(--switch-rail-off)',
    railColorActive: 'var(--switch-rail-on)',
    loadingColor: 'var(--muted-foreground)',
    // 用在轨道上的 #checked / #unchecked 文字。
    // 轨道固定为开启深灰、关闭浅灰，两套主题一致；文字仍用固定白。
    textColor: 'var(--on-solid)',
    // 图标画在白色滑块里（滑块色未覆盖，仍是 Naive 的 #FFF），不能用反色块的前景色
    iconColor: 'var(--muted-foreground)',
    boxShadowFocus: '0 0 0 2px var(--ring)',
    // 轨道与滑块都做成胶囊
    railBorderRadiusSmall: 'var(--radius-full)',
    railBorderRadiusMedium: 'var(--radius-full)',
    railBorderRadiusLarge: 'var(--radius-full)',
    buttonBorderRadiusSmall: 'var(--radius-full)',
    buttonBorderRadiusMedium: 'var(--radius-full)',
    buttonBorderRadiusLarge: 'var(--radius-full)',
  },

  /* Message 的每个变量都有 6 组变体（无后缀 + Info / Success / Error / Warning / Loading）。
     只覆盖无后缀那组的话，message.success() 这类带类型的消息会全部退回 Naive 默认值
     —— 深色下它的 textColor2 偏灰、popoverColor 偏紫，与页面底几乎糊在一起。 */
  Message: {
    color: 'var(--muted)',
    colorInfo: 'var(--muted)',
    colorSuccess: 'var(--muted)',
    colorError: 'var(--muted)',
    colorWarning: 'var(--muted)',
    colorLoading: 'var(--muted)',

    textColor: 'var(--foreground)',
    textColorInfo: 'var(--foreground)',
    textColorSuccess: 'var(--foreground)',
    textColorError: 'var(--foreground)',
    textColorWarning: 'var(--foreground)',
    textColorLoading: 'var(--foreground)',

    // 图标保留语义区分，但取项目自己的强调色，不用 Naive 的那套调色板
    iconColor: 'var(--muted-foreground)',
    iconColorInfo: 'var(--muted-foreground)',
    iconColorSuccess: 'var(--success)',
    iconColorError: 'var(--destructive)',
    iconColorWarning: 'var(--warning)',
    iconColorLoading: 'var(--muted-foreground)',

    boxShadow: 'var(--shadow-popover)',
    boxShadowInfo: 'var(--shadow-popover)',
    boxShadowSuccess: 'var(--shadow-popover)',
    boxShadowError: 'var(--shadow-popover)',
    boxShadowWarning: 'var(--shadow-popover)',
    boxShadowLoading: 'var(--shadow-popover)',

    closeIconColor: 'var(--subtle-foreground)',
    closeIconColorHover: 'var(--foreground)',
    closeIconColorPressed: 'var(--foreground)',
    closeColorHover: 'var(--accent)',
    closeColorPressed: 'var(--accent)',

    borderRadius: 'var(--radius-md)',
  },

  /* 头像（uid 派生的透明 Identicon）统一用 --muted 当圆底。
     Avatar 的 self 会按所在浮层分别取值：普通页面用 color，Modal 内用 colorModal，
     Popover 内用 colorPopover —— 只覆盖 color 的话，弹窗里的头像仍会退回
     card/avatarColor 合成色，所以三个都要写。 */
  Avatar: {
    color: 'var(--muted)',
    colorModal: 'var(--muted)',
    colorPopover: 'var(--muted)',
  },

  // Divider 的颜色变量叫 color，没有 dividerColor
  Divider: {
    color: 'var(--border)',
    textColor: 'var(--muted-foreground)',
  },

  // Tabs 的标签承担区域标题，默认 14px 低于设计细则的三级标题下限
  Tabs: {
    tabFontSizeSmall: '15px',
    tabFontSizeMedium: '15px',
    tabFontSizeLarge: '16px',
    tabFontWeight: '500',
    tabFontWeightActive: '600',
  },
}

/**
 * 按主题把 var(--token) 展开成具体值。
 * 圆角变量保持原样不展开 —— 它由 CSS 的 @supports 在平滑曲率下放大，
 * 一旦展开成固定 px 就跟不上曲率了，而圆角也不参与 Naive 的颜色运算。
 */
function materialize(node, tokens) {
  if (typeof node === 'string') {
    return node.replace(/var\(--([\w-]+)\)/g, (whole, name) =>
      name.startsWith('radius') ? whole : (tokens[name] ?? whole),
    )
  }
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, materialize(v, tokens)]))
  }
  return node
}

export const lightThemeOverrides = materialize(baseOverrides, { ...lightTokens, ...staticTokens })
export const darkThemeOverrides = materialize(baseOverrides, { ...darkTokens, ...staticTokens })
