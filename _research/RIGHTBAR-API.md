# 右侧栏 (Right Sidebar) 自定义标签页 API —— 侦察报告

> 侦察对象：本机已安装的 DSH（`resources\app.asar\dsh`，`0.2.2-rc.3`）。
> 方法：**只读**读取 asar 内的包源码（这些包带完整 `src/**.ts`）+ `README.md`。
> 客户端 Inspect 桥（`cordis_inspect_query` client/Slots）在本会话里连接超时 2 次，因此**全部结论来自源码而非活体 Slot 树**；源码包内 `src/` 是 TypeScript 原件，可信度等同于源码确认。

---

## 0. 结论（一句话）

**有公开 API，而且不需要改内置包。** 分两阶段：
① 用客户端服务 **`ctx.sidebarRightTabs.register(definition)`** 声明「标签类型」（元数据）；
② 用 **`ctx.slots.register({ name: 'sidebar.right.pane.tab', key: definition.id }, Body)`** 把 React 组件挂到 keyed slot `sidebar.right.pane.tab` 上，key 必须等于 `definition.id`。
打开用 **`ctx.sidebarRight.openTab(kind)`**。
产品自己的 guide tab 走的**就是同一条路径**（`src/client/index.ts:232` 与 `:290`），并且 `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` 是仓库外类型的活证据。

---

## 1. 确切 API：服务名 / 方法签名 / 参数对象

### 1.1 两个客户端服务（由 `@deepseek-ai/dsh-client-ui-sidebar-right` 提供）

```ts
// src/client/index.ts:91-98
declare module '@deepseek-ai/cordis' {
  interface Context {
    sidebarRight: SidebarRightController   // 导航面：openTab / openResource / 布局操作
    sidebarRightTabs: SidebarRightTabRegistry  // 标签类型注册表（阶段一）
  }
}
```

- 提供方式：`ctx.reflect.provide('sidebarRightTabs', tabs)` / `provide('sidebarRight', controller)` — `src/client/index.ts:182-183`。**这是 `ctx.xxx` 服务，不是 slot**。
- 插件侧声明依赖：`inject: ['slots', 'sidebarRightTabs', 'sidebarRight']`（服务名精确字符串，见 documentpreview `src/client/index.ts:83`）。
- **结论：`ctx.rightSidebar.register(...)` / `ctx.panels.register(...)` 不存在。** 正确名字是 `ctx.sidebarRightTabs`。

### 1.2 阶段一：`ctx.sidebarRightTabs.register(definition): () => void`

精确签名（`src/client/tab-registry.ts:253`）：

```ts
register(definition: SidebarRightTabDefinition): () => void   // 返回幂等 disposer
```

`SidebarRightTabDefinition` 全部字段（`src/client/tab-registry.ts:94-139`）：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | `string` | ✅ | 本实现在 tab 系统里的身份，全局唯一（用包名）。**同时是阶段二 body/title 注册用的 key**。重复注册同 id 抛错 |
| `kind` | `string` | ✅ | 类型判别符，`openTab(kind)` 用的就是它。同 kind 最多「1 个 builtin + 1 个 extension」共存，其余冲突抛错 |
| `multiple` | `boolean` | ✗ | 每次打开产生独立内容（终端这类）。省略 = 每个 pane 一种 kind 只有一个页面 |
| `keepMounted` | `boolean` | ✗ | 访问过的 body 在隐藏 / 切 Session / docking 时保留挂载。默认 false |
| `patterns` | `readonly string[]` | ✗ | **资源类型**才有：匹配 `dsh-resource://` 地址的 glob。**页面类型（我们要的）省略它** |
| `priority` | `'extension' \| 'builtin' \| 'fallback'` | ✗ | 认领地址时的优先级带。**默认 `extension`**（外部插件默认最高） |
| `canOpen` | `(address: string) => boolean` | ✗ | 否决已匹配的地址 |
| `title` | `(address: string) => string` | ✅ | tab 胶囊文字，**在打开时快照进 layout 记录**。页面类型收到的 address 是 `sidebar://<kind>` |
| `guide` | `readonly SidebarRightGuideEntry[]` | ✗ | guide 页上的入口卡片；省略就不出现在 guide |

`SidebarRightGuideEntry`（`src/client/tab-registry.ts:62-83`）：
`id`(必填，provider 内唯一) · `order`(必填，数值升序) · `title()`(必填，thunk) · `description?()`(thunk) · `icon?: ComponentType<IconProps>` · `commandId?: ShortcutCommandId`。

### 1.3 阶段二：keyed slot `sidebar.right.pane.tab`

Slot 声明（`src/client/contract/slots.ts:52-64`）：

```ts
'sidebar.right.pane.tab': {
  kind: 'keyed'
  scope: 'session'          // → body 拿到 sessionId
  hookContext: TabHookContext
  inject: SidebarRightTabInjected   // → body 拿到 useTabInfo
}
```

body 注册（照抄 `src/client/index.ts:290-304` 的 guide 写法）：

```ts
ctx.slots.register(
  { name: 'sidebar.right.pane.tab', key: definition.id, locale?, inject?, children? },
  BodyComponent,
)
```

- **`key` 必须等于 `definition.id`**（注释明确：`src/client/contract/slots.ts:52-58` "dispatched with the `id` of the type in force"、`tab-registry.ts:95-101` "it is the key its body and title register under"）。
- 一定要包在 `ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(...))` 里，等 slot 出现再注册。
- 可选第三个 seat：`sidebar.right.pane.tab.title`（同样 key），用于**动态标题**；不注册就用阶段一的 `title(address)` 快照文字。
- 可选：`sidebar.right.tab.menu.item`（list）往该 tab 的右键菜单追加内容级动作；`sidebar.right.tab.guide`（chain）替换 guide 正文。

### 1.4 打开：`ctx.sidebarRight.openTab(kind, options?)`

精确签名（`src/client/service.ts:250`）：

```ts
openTab<K extends string>(kind: K, options?: SidebarRightOpenTabOptions<K>): void
```

```ts
// service.ts:156-176
interface SidebarRightPlacement {
  paneId?: PaneId          // 落到指定 pane
  preferNewPane?: boolean  // 优先新开 pane（受两 pane / 宽度限制）
  replaceTab?: TabId       // 占用该 tab 的位置并关掉它
  revealIfOpened?: boolean // 资源 tab 默认去重；false 允许重复（页面 tab 永远在 pane 内去重）
}
// service.ts:198-201
interface SidebarRightOpenTabOptions<K> extends SidebarRightPlacement {
  params?: SidebarRightTabParamsFor<K>   // 进 navigation.params
}
```

同族：`openTabIn(sessionId, kind, options)`（指定 Session）、`openResource(address, options)`、`toggleExpanded()`、`isExpanded()`、`close(tabId)`、`focus(tabId)`、`split(paneId?)`、`float(tabId, rect?)`、`dock(paneId)`。**docked tab 的 open 会自动展开右栏**（"content the user cannot see is not opened"）。

---

## 2. tab 的元数据：图标 / 标题 / 顺序 / 可关闭 / 默认打开

| 问题 | 答案 | 依据 |
|---|---|---|
| **标题** | 阶段一 `title(address)` 返回字符串，**打开时快照**；要动态标题就注册 `sidebar.right.pane.tab.title` seat | `tab-registry.ts:131-136`；README:156 |
| **图标** | **tab 胶囊没有图标 API**，胶囊只显示文字。唯一能放图标的地方是 `guide[].icon`（`ComponentType<IconProps>`），显示在 guide 页的入口卡片上 | `tab-registry.ts:81-82`；`slots.ts:59-64` 只有文字标题 |
| **顺序** | 两种：① guide 页入口卡片顺序 = `guide[].order` 升序（内置：files=10、terminal=20、browser=30）② **tab 条里的顺序没有元数据**，等于打开顺序，由 dockkit layout 决定 | `tab-registry.ts:66-68`、`:410-411`；files `definition.tsx:31-34`、browser `definition.tsx:22-23` |
| **是否可关闭** | **定义里没有 `closable` 字段**。关闭由 layout 规则决定：任何 tab 都能关；唯一例外是「唯一剩下的 docked guide tab」不画关闭控件、忽略中键、程序化关闭也不记录。若要在关闭时做清理，用 `ctx.sidebarRight.registerCloseHandler(kind, handler)`（同步、返回前保留后台清理） | README:74；`service.ts:212-213`；terminal `src/client/index.ts:76-78` |
| **默认打开** | 定义里**没有** `default/open` 字段。默认页由 `defaultSeed()` 计算：所有已注册 guide 入口**恰好 1 个**时直接打开该 kind，否则打开 guide。实际项目里必有 files/browser/terminal 等多个入口 → 你的 tab 不会自动成为默认页。要让它出现就显式 `ctx.sidebarRight.openTab(kind)` | `contract/seed.ts:26-33`；README:127 |
| **页面地址** | 页面 tab 记录在 `sidebar://<kind>`，这个 scheme 是包内私有、调用方永远不用拼 | `contract/seed.ts:38-47` |

---

## 3. 最小代码（可直接照抄进本仓库的 `client.js`）

### 3.1 `package.json` 需要加一行（`dsh.client.inject`）

```jsonc
"dsh": {
  "bundle": { "patch": "./cordis.patch.yml" },
  "client": {
    "platform": "web",
    "immediately": true,
    "inject": [
      "@deepseek-ai/dsh-client-ui-conversation",
      "@deepseek-ai/dsh-client-ui-sidebar-right"   // ← 新增：保证右侧栏客户端插件先加载
    ]
  }
}
```

依据：documentpreview 用同一手法声明对 sidebar-right 的依赖（`dsh-client-ui-sidebar-documentpreview/package.json:31-42`）。

### 3.2 `client.js` 里的注册（本仓库现有 `inject: ['slots']` 的那段）

```js
/* 常量：id 既是类型身份，也是 body seat 的 key；kind 是 openTab 的名字 */
const LAB_KIND = 'virtual-lab';
const LAB_ID = '@local/virtual-lab';
const LAB_GUIDE_ORDER = 40;   // files=10, terminal=20, browser=30，所以排它们后面

/* tab 正文：普通 React 组件，props 由 slot 框架注入 */
function LabTabBody(props) {
  // useTabInfo() -> { sidebar: {expanded, fullscreen}, panel: {id, isFloating}, tab: {...} }
  const info = props.useTabInfo();
  const tab = info.tab;
  return h(
    'div',
    { style: { padding: '12px 14px', fontSize: 12, lineHeight: 1.6 } },
    h('div', { style: { letterSpacing: '.24em', color: 'var(--dsw-alias-label-primary)' } }, 'NEXUS / VIRTUAL LAB'),
    h('div', null, 'session: ' + String(props.sessionId)),
    h('div', null, 'tab: ' + String(tab.id) + '  kind: ' + String(tab.kind)),
    h('div', null, 'pane: ' + String(info.panel.id) + (info.panel.isFloating ? ' (floating)' : '')),
    h('div', null, 'visible: ' + String(tab.visible) + '  expanded: ' + String(info.sidebar.expanded)),
  );
}

return {
  // 三个服务都必须声明：slots 挂 body，sidebarRightTabs 注册类型，sidebarRight 负责 openTab
  inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
  apply(ctx) {
    /* ---- 阶段一：声明标签类型（元数据） ---- */
    ctx.effect(() => ctx.sidebarRightTabs.register({
      id: LAB_ID,
      kind: LAB_KIND,
      priority: 'extension',   // 页面类型其实用不到带序，写上无害；默认值就是它
      keepMounted: true,       // 切 tab / 折叠右栏时保留挂载（轮询型 UI 建议开）
      title: () => 'NEXUS',    // 胶囊文字，打开时快照
      guide: [{
        id: 'open',
        order: LAB_GUIDE_ORDER,
        title: () => '虚拟 AI 研究所',
        description: () => '打开 NEXUS 多智能体研究所控制台',
        // icon: (p) => h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, ... }, ...),  // 可选
      }],
    }), 'virtual-lab: rightbar tab type');

    /* ---- 阶段二：把 React 组件挂到 keyed slot，key === id ---- */
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: LAB_ID },
      LabTabBody,
    )), 'virtual-lab: rightbar tab body');

    /* 已有代码保留 …… */
  },
};
```

### 3.3 从别处打开它

```js
ctx.sidebarRight.openTab('virtual-lab');                    // 展开右栏并聚焦该页
ctx.sidebarRight.openTab('virtual-lab', { paneId });        // 指定 pane
ctx.sidebarRight.openTab('virtual-lab', { replaceTab: tabId }); // 顶替某个 tab
ctx.sidebarRight.toggleExpanded();                          // 只开/关右栏，不换 tab
```

### 3.4 可选：动态标题

```js
ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
  { name: 'sidebar.right.pane.tab.title', key: LAB_ID },
  function LabTitle(props) { return h('span', null, 'NEXUS ' + String(props.useTabInfo().tab.kind)); },
)), 'virtual-lab: rightbar tab title');
```

---

## 4. 「如果不存在公开 API」这个分支的结论

**不适用 —— 公开 API 存在。** 不需要 `openRightbar()` + 替换 pane 这类 hack，也没有「只能由内置包注册」的限制。

反证（三条独立证据）：
1. 产品自己的 guide tab 通过**同一条公开路径**注册，代码注释明说「the guide registers through those stages unmodified, exactly as a type shipped from another package does」（`src/client/index.ts:22-25`，实现见 `:232` 与 `:290-308`）。
2. `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` 是独立包，它不认识 sidebar-right 的内部 store，只 import 类型 + 调三个公开入口（`src/client/index.ts:94` 注册类型、`:104-119` 注册 body、`:120-123` 注册 title）。
3. registry 的 key 域刻意留成开放 string：「The key domain stays the open string space because a tab type may ship from outside this repository」（`src/client/contract/slots.ts:6-8`）。

---

## 5. `ctx.layout` 与 `usePanelInfo` 的确切语义（**重要纠偏**）

### 5.1 `ctx.layout.openRightbar(track, fullscreen)` **不是**「打开右栏」

```ts
// dsh-client-ui-layout/src/client/service.ts:44-53
openRightbar(track: boolean, fullscreen: boolean): void
closeRightbar(): void
```

它只做一件事：**把右栏的「表现」上报给 frame**（并在 frame store 里置 `rightbarShown = true`）。

- `track`：普通面板是否在 CSS grid 里预留一列宽度（`AppFrame.tsx:192-195` 用它算列宽；`fullscreen` 时也保留底下那列）。
- `fullscreen`：是否覆盖整个视口、隐藏外层 resize handle。
- 它**不改变右栏展开状态，也不往面板里放任何内容**：`rightbar` slot 无论展开与否都由 frame 渲染（`AppFrame.tsx:321-323`），真正决定「画不画内容」的是右侧栏自己那套 store。方向是 **右侧栏 → frame 单向上报**：`syncPresentation({shown,track,fullscreen})` → `layout.openRightbar(...)`（`ui-sidebar-right/src/client/index.ts:221-224`）。
- 所以手调 `openRightbar(true,false)` 的典型后果是：**space 被预留出来了，但下次右侧栏状态提交时被覆盖回去**，中间还可能闪一个空列。
- 正确打开方式：`ctx.sidebarRight.openTab(kind)`（自动展开）或 `ctx.sidebarRight.toggleExpanded()`。

### 5.2 `selectPanel(panelId)` 管的是**中间主列**，与右栏无关

```ts
// layout/service.ts:16-22, 31-36, 72-78
type MainPanelId = Branded<'MainPanelId'>
interface PanelInfo { readonly activePanelId: MainPanelId | null }  // null = 显示 Conversation
selectPanel(panelId: MainPanelId | null): void
```
- 选中一个注册在 `main` slot 的「全局中央面板」；`null` 回到对话。
- 未注册的 id **抛错** `layout.selectPanel: main panel "..." is not registered`，并且保留原选择。
- 内部先 `this.navigation.abort()` 取消上一次未完成的导航。
- **不能**用它替换右侧栏的 pane。

### 5.3 `usePanelInfo` 返回什么

- 类型：`UsePanelInfo = SnapshotSelectorHook<PanelInfo>`（`layout/src/client/index.ts:34`），即 `usePanelInfo(selector)` 的 selector 收到 **`{ activePanelId: MainPanelId | null }`**，返回选中片段。
- 它是 **root 作用域 slot 的注入 hook**（`layout/src/client/index.ts:51` 的 root props），只给注册在 root slot 的组件用；右栏 tab body 拿不到它。
- 插件代码里读同一份状态用服务：**`ctx.layout.panelInfo.getSnapshot()`** / `.subscribe(...)`（`service.ts:29-30`，`HostObservable<PanelInfo>`）。
- 实例：`RightbarRoot` 用 `usePanelInfo(info => info.activePanelId === null)` 判断「主列是否在显示对话」，从而决定右栏是否可见（`ui-sidebar-right/src/client/shell/RightbarRoot.tsx:34-37`）；右侧栏服务也订阅它来判断 on-screen Session（`ui-sidebar-right/src/client/index.ts:171-174`）。

### 5.4 tab body 里该用的 hook：`useTabInfo()`（不是 `usePanelInfo`）

`src/client/contract/slots.ts:184-215` 定义了返回结构：

```ts
{
  sidebar: { expanded: boolean, fullscreen: boolean },
  panel:   { id: PaneId, isFloating: boolean },
  tab: TabRecord & {
    visible: boolean            // 前台 Session + 展开 + 被选中才 true
    navigation: { address: string, params, revision: number }
    signal: AbortSignal         // 只在记录消失或插件卸载时 abort，隐藏/切 Session 不 abort
    actions: {
      openResource(address, options?): void
      openTab(kind, options?): void
      close(): void
      bindCommands({ refresh? }): () => void
    }
    refreshShortcut?: ShortcutCatalogEntry
  }
}
```

实现见 `tab-info.ts:29-55`（`tabInfoFactory`）。body 组件通过 props 拿到它（`props.useTabInfo`）——名字是把注入键 `tabInfo` 前缀成 `useTabInfo`，证据：`TextPreview.tsx:67-70` 的解构、`GuideBody.tsx:56-59` 的 props 组合类型。

---

## 6. 坑（读完省一小时）

1. **不要再自己套一个 `position: fixed; inset: 0` 的全屏 overlay**。本仓库现有的 `NexusHud` 是 viewport 级 overlay；作为右栏 body 必须渲染**流内**内容（`height:100%`/`overflow:auto`），否则会盖住整个窗口。
2. **`id` 不能和别的插件撞**，全局唯一；`kind` 与「builtin + extension」组合有关，撞了会 `throw`（`tab-registry.ts:256-262`）。
3. **阶段一做了、阶段二没做** = 能打开但正文空。两个都要注册。
4. **`title` 是快照**，切语言不会变；要跟随语言就注册 title seat 或让用户重开 tab。
5. **没有 session 就没有右栏**（state 按 session id 存在），hero 屏上不显示。
6. `ctx.slots.inject` 要在 fiber 存活期调用；照 `ctx.effect(() => ctx.slots.inject(...))` 写最稳（终端 `src/client/index.ts:95-99` 就是这写法）。
7. 若你的 body 需要自己的 store：注册第二参数时传 `store`，并在 options 里传 `locale` 才有 `t`。本仓库自带 i18n，可不传。

---

## 7. 来源索引（路径均为 `...\app.asar\dsh\node_modules\@deepseek-ai\` 下）

| 事实 | 文件 | 行号 | 置信度 |
|---|---|---|---|
| 两个服务声明（`sidebarRight` / `sidebarRightTabs`） | `dsh-client-ui-sidebar-right\src\client\index.ts` | 91-98 | 源码确认 |
| 服务 provide | 同上 | 182-183 | 源码确认 |
| 「两阶段注册，guide 走同一公开路径」 | 同上 | 22-25 | 源码确认 |
| guide 用公开路径注册（类型 + body + title） | 同上 | 232, 290-308 | 源码确认 |
| `register(definition)` 签名与抛错 | `...\src\client\tab-registry.ts` | 253-281 | 源码确认 |
| `SidebarRightTabDefinition` 全字段 | 同上 | 94-139 | 源码确认 |
| `SidebarRightGuideEntry`（含 icon/order/commandId） | 同上 | 62-83 | 源码确认 |
| priority 三带 + 默认 extension | 同上 | 49-59 | 源码确认 |
| keyed seat `sidebar.right.pane.tab` 声明 | `...\src\client\contract\slots.ts` | 52-64 | 源码确认 |
| title seat / guide chain / menu.item | 同上 | 73-78, 84-89, 105 | 源码确认 |
| `SidebarRightTabInfo` + `actions` | 同上 | 156-215 | 源码确认 |
| `tabInfoFactory` → `useTabInfo` 实现 | `...\src\client\tab-info.ts` | 29-55 | 源码确认 |
| `ISidebarRight.openTab` / `openResource` | `...\src\client\service.ts` | 216-250 | 源码确认 |
| `SidebarRightPlacement` / OpenTabOptions | 同上 | 156-176, 198-201 | 源码确认 |
| 默认页规则 `defaultSeed` | `...\src\client\contract\seed.ts` | 26-33 | 源码确认 |
| 页面地址 `sidebar://<kind>` | 同上 | 38-47 | 源码确认 |
| 两阶段 API 文档 | `dsh-client-ui-sidebar-right\README.md` | 83-90 | 源码确认 |
| `ctx.sidebarRight` 全貌文档 | 同上 | 93-105 | 源码确认 |
| 外部包活样例（类型 + body + title） | `dsh-client-ui-sidebar-documentpreview\src\client\index.ts` | 94, 104-119, 120-123 | 源码确认 |
| 外部页面类型的 definition | 同上 `src\client\definition.ts` | 45-55 | 源码确认 |
| 带 guide 入口 + multiple 的样例 | `dsh-client-ui-sidebar-terminal\src\client\index.ts` | 72-75, 95-102 | 源码确认 |
| guide order 内置值（files 10 / terminal 20 / browser 30） | `...-files\src\client\definition.tsx` | 31-37 | 源码确认 |
| 同上 | `...-browser\src\client\definition.tsx` | 22-24 | 源码确认 |
| `PanelInfo` / `ILayout` / `selectPanel` / `openRightbar` | `dsh-client-ui-layout\src\client\service.ts` | 19-54, 72-78, 98-105 | 源码确认 |
| `usePanelInfo` 类型与 root 注入 | `dsh-client-ui-layout\src\client\index.ts` | 34, 51 | 源码确认 |
| `openRightbar` 只改 frame store 的 layoutInfo | `dsh-client-ui-layout\src\client\stores.ts` | 129-144 | 源码确认 |
| frame 用 `rightbarTrack`/`rightbarShown` 算列宽 | `dsh-client-ui-layout\src\client\AppFrame.tsx` | 192-195, 321-323, 338 | 源码确认 |
| 右侧栏 → frame 单向上报 presentation | `dsh-client-ui-sidebar-right\src\client\index.ts` | 221-224 | 源码确认 |
| `RightbarRoot` 用 `usePanelInfo` | `...\src\client\shell\RightbarRoot.tsx` | 34-37 | 源码确认 |
| 模块加载器厂函数格式（手写 client.js） | `dsh-agent-preset\skills\dsh-doc\templates\decoration\client.js` | 1-22 | 源码确认 |
| `dsh.client` 依赖声明格式 | `dsh-client-ui-sidebar-documentpreview\package.json` | 29-45 | 源码确认 |
| `IconProps` 字段 | （`dsh-client-ui-primitives` 打包进 web bundle，未能在 asar 内定位） | — | **未确认** |
| type 注册了但 body 没注册时的占位 UI | 源码只写了「kind 无 in-force 类型时显示 nothing can view this」，反向情形未明示 | — | **未确认** |
| 活体 Slot 树（客户端 Inspect） | `cordis_inspect_query` client/Slots | — | **未确认（超时）** |

---

## 8. 一句话行动项

把 `ctx.sidebarRightTabs.register({ id:'@local/virtual-lab', kind:'virtual-lab', keepMounted:true, title:()=>'NEXUS', guide:[{id:'open',order:40,title:()=>'虚拟 AI 研究所'}] })` 和 `ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name:'sidebar.right.pane.tab', key:'@local/virtual-lab' }, LabTabBody))` 加进 `client.js` 的 `apply(ctx)`，并在 `inject` 里加上 `'sidebarRightTabs','sidebarRight'`、在 `package.json` 的 `dsh.client.inject` 里加上 `@deepseek-ai/dsh-client-ui-sidebar-right`，然后用 `ctx.sidebarRight.openTab('virtual-lab')` 打开。
