# DSH 插件 API 速查表（从本机已安装源码取证）

> **取证对象**：本机 `DeepSeek Harness` 桌面版，`@deepseek-ai/dsh` **0.2.2-rc.3**，profile `desktop`。
> **asar 锚点**（下文所有 `@deepseek-ai/...` 路径都相对它）：
> `C:\Users\24939\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules`
> **目标插件**：`@local/virtual-lab`（`D:\pycharmProjects\DSH\dsh-plugin-virtual-lab`，Host 半边 `index.js` + Client 半边 `client.js`）。
>
> **读 asar 的唯一手法**：`DeepSeek Harness.exe` + `ELECTRON_RUN_AS_NODE=1` 即变成 asar-aware 的 node。
> 注意：本机 shell 是 **PowerShell 5.1**，`ProcessStartInfo.ArgumentList` 不存在（见「坑与不可用」第 1 条）；可用配方见文末附录。
> 每个包都随 asar 附带了 **完整 `src/*.ts`**（`exports["./src/*"]`），这才是最权威的契约来源 —— `lib/types/*.d.ts` 在 asar 里**没有打包**。

**置信度标注**：`源码确认` = 直接读到实现/类型定义；`推断` = 由相邻证据推出的结论，未逐行验证。

---

## 0. 插件两半边的装配契约（先看这个）

**结论**：Host 半边 = 一个导出 `apply(ctx, config)` 的 ESM 模块；Client 半边 = 一个 `window.__ModuleLoader__.load({id, factory})` 包裹的浏览器脚本，两者靠 `package.json` 的 `exports` + `dsh` 字段接到 DSH 上。

**确切签名 / 清单**（`package.json`）：
```json
{
  "type": "module",
  "exports": { ".": "./index.js", "./client": "./client.js", "./locale/*.json": "./locale/*.json" },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "immediately": true, "inject": ["@deepseek-ai/dsh-client-ui-conversation"] }
  }
}
```
- Host 半边：`export function apply(ctx, config)`；可选 `export const name` / `export const inject = ['llm','tools',...]` / `export const Config`（Schemastery schema，同名 `Config` interface）。
- Client 半边：客户端模块表只认 `exports["./client"]` 指向的**已构建** bundle；`dsh.client.platform = 'web'`，可选 `inject`（包名依赖边）与 `immediately`。
- bundle 由 Host 的 `dsh-client-modules` 通过 `GET/HEAD /plugins/<pkg>/client.js[,<pkg2>/client.js]&rev=...` 提供，`PLUGIN_ROUTE = '/plugins'`。

**最小骨架**：
```js
// index.js (Host)
export const name = 'virtual-lab'
export const inject = ['llm', 'subagents', 'tools', 'webServer']

export function apply(ctx, config) {
  ctx.effect(() => ctx.webServer.register({ /* 见 §6 */ }), 'virtual-lab: http route')
  ctx.tools.register(/* 见 §3 */)
}
```
```js
// client.js (Client) —— 就是本仓库现有 client.js 的形状，正确
window.__ModuleLoader__.load({
  id: '@local/virtual-lab',          // 必须等于 package.json 的 name
  factory(require) {
    const React = require('react')
    // ...
    return {
      inject: ['slots'],
      apply(ctx) { /* 见 §8 */ },
    }
  },
})
```

**来源**：
- `@deepseek-ai/dsh-client-ui-brand-official/package.json`（`exports`/`dsh.client`/`files` 的完整范例）
- `@deepseek-ai/dsh-client-modules/src/index.ts:234`（`const PLUGIN_ROUTE = '/plugins'`）、`:703-708`（prefix resource 路由）
- `@deepseek-ai/dsh-base/package.json`（`"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`）
- `@deepseek-ai/dsh/docs/subsystems/client-modules.md:94,104`（`dsh.client` 声明与 `/plugins/...` 地址形式）
- `@deepseek-ai/dsh/docs/user/develop/basic/index.md:87-101`（`inject` 依赖声明）

**置信度**：`源码确认`

---

## 1. `ctx.llm` —— 一次性 chat completion

**结论**：**没有** `complete()` / `chat()` 这类一次性方法；唯一入口是 **`ctx.llm.stream(options)`**（返回 `AsyncIterable<StreamChunk>`），自己用 `BlockAssembler` 拼出文本。**不需要绑定任何 agent/session**（`sessionId` 是可选的，只为路由/回放分桶；`system` 字段专为 one-shot 调用者准备）。

**确切签名**：
```ts
// 服务名：'llm'（super(ctx, 'llm')）；inject: ['llm']
ctx.llm.stream(options: GenerateOptions): AsyncIterable<StreamChunk>
ctx.llm.prepareCall(config: LlmCallConfig, signal: AbortSignal,
                     configure?: (controls, model) => LlmCallControls): Promise<PreparedCall>  // PreparedCall.stream(options)
ctx.llm.listProviders(): LlmProviderInfo[]                       // [{ id, name }]，id 就是 provider 路由键
ctx.llm.listModels(provider: string): Promise<readonly LlmModelInfo[]>

interface GenerateOptions {
  provider: string                       // 必填，注册过的路由键
  model: string                          // 必填
  messages: RequestMessage[]             // 必填；元素是 Message 或 {role:'user', content:[...]}（无 id/source）
  system?: string                        // one-shot 系统提示词
  temperature?: number
  maxTokens?: number
  stop?: string[]
  reasoningEffort?: string
  tools?: ToolSchema[]                   // provider 无关的工具声明
  toolHistory?: ToolHistory
  signal?: AbortSignal
  sessionId?: Branded<'SessionId'>
  purpose?: <声明的 purpose 键>            // 需 module augmentation，见「坑」第 6 条；不用就不传
}

type ContentBlock = { type:'text'; text:string }
                  | { type:'reasoning'; text:string }
                  | { type:'image'; attachment; offloaded? }
                  | { type:'file'; attachment }
                  | { type:'tool-call'; id; name; arguments:string } | ...

type StreamChunk =
  | { type:'block-start'; index:number; blockType }
  | { type:'text-delta'; index:number; text:string }
  | { type:'reasoning-delta'; index:number; text:string }
  | { type:'tool-call-delta'; index:number; id; name?; argumentsDelta:string }
  | { type:'block-end'; index:number; block:ContentBlock }
  | { type:'usage'; usage:TokenUsage }
  | { type:'finish'; reason:FinishReason; replayState? }   // 终止块，永远恰好一个

class BlockAssembler {
  push(chunk: StreamChunk): void
  blocks(): ContentBlock[]
  get usage(): TokenUsage | undefined
  get finish(): FinishReason          // 没有 finish 块时返回 { kind: 'stop' }
}
```

**最小可用代码**（可直接粘进 Host 半边）：
```js
import { BlockAssembler } from '@deepseek-ai/dsh-llm'

/** 一次性轻量 LLM 回合（规划类 agent 用）。返回纯文本。 */
async function llmOnce(ctx, { provider, model, system, prompt, temperature = 0.3, maxTokens = 900, signal }) {
  const assembler = new BlockAssembler()
  for await (const chunk of ctx.llm.stream({
    provider,
    model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    temperature,
    maxTokens,
    ...(signal === undefined ? {} : { signal }),
  })) assembler.push(chunk)

  const finish = assembler.finish
  if (finish.kind === 'error' || finish.kind === 'aborted') {
    throw new Error(`llm ${finish.kind}: ${finish.failure?.code ?? 'unknown'}`)
  }
  return assembler.blocks()
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('')
}

// 路由解析（不要硬编码）：本机 desktop profile 的默认路由见下
// const providers = ctx.llm.listProviders().map(p => p.id)   // 例：['deepseek-account', ...]
```

**本机实际可用的 provider/model**：profile 的 `cordis.patch.yml` 把默认模型钉成
`provider: deepseek-account` / `model: deepseek-flash`（`C:\Users\24939\.dsh\profiles\desktop\cordis.patch.yml`，`agent-default-model` 行）。
插件里建议做成 `config.provider` / `config.model` 两个字段并默认这组值，用 `ctx.llm.listProviders()` 兜底校验。

**失败处理**：`stream()` 不会抛（adapter 的异常被规范化成终止 `finish` 块）；`reason.kind ∈ {'stop','tool-calls','max-tokens','aborted','error'}`，`reason.failure.code ∈ {NO_ADAPTER, MISSING_CREDENTIAL, AUTH, RATE_LIMIT, CONTEXT_WINDOW_EXCEEDED, ...}`。用 `code` 分支，别匹配 message 文本。

**来源**：
- `@deepseek-ai/dsh-llm/src/types.ts:564-606`（`GenerateOptions` 全字段）、`:496-508`（`StreamChunk`）、`:69-72`（`TextBlock`）、`:230-235`（`LlmProviderInfo = {id,name}`）、`:517-528`（`ToolSchema`）
- `@deepseek-ai/dsh-llm/src/index.ts:58-60`（`declare module '@deepseek-ai/cordis'` → `interface Context { llm: LlmRuntime }`）、`:378`（`super(ctx, 'llm')`）、`:1185-1187`（`stream`）、`:498`（`listProviders`）、`:275`（`listModels`）
- `@deepseek-ai/dsh-llm/src/assembler.ts:38`（`class BlockAssembler`）、`:158`（`blocks()`）、`:187`（`finish`）
- 真实调用者：`@deepseek-ai/dsh-session-title-llm/src/index.ts:252-290`（`prepareCall` + `new BlockAssembler()` + 循环 push + `assembler.blocks()`）
- `@deepseek-ai/dsh-compaction-basic/src/summarizer.ts:144,163`（最朴素的 `for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk)`）

**置信度**：`源码确认`

---

## 2. `ctx.subagents` —— 内置本地 subagent provider

**结论**：
1. 内置 provider 名字字符串是 **`'spawn'`** 和 **`'fork'`**（由 `@deepseek-ai/dsh-base` 的 `cordis.patch.yml` 显式指定 `providerName`）。**没有 `'local'` 这个名字**。
2. **没有**枚举已注册 provider 的列表 API；只有 `getProvider(name)`（另有 `subagent/provider-added` 事件）。
3. `delivery: 'parent' | 'caller'`：`'parent'` 会通知模型（父 agent 收到子 agent 的收尾消息）；`'caller'` 只把结果返回给调用者。**插件主动编排时用 `'caller'`**（否则会往父会话里塞消息）。
4. `parent: Agent` 从 **`exec.agent`**（工具执行上下文）拿最可靠；也可以用 `ctx.agents.requireInitiator()` / `ctx.agents.get(id)` / `ctx.agents.list()`。
5. `activation.result` 是 `Promise<SubagentResult>`，`output` 是 `readonly ContentBlock[]`，取文本 = 过滤 `type==='text'` 后 join。

**确切签名**：
```ts
// 服务名：'subagents'；inject: ['subagents']（需要 ctx.agents 时再加 'agents'）
ctx.subagents.startActivation(spec: SubagentActivationSpec): Promise<SubagentActivation>
ctx.subagents.startActivation(spec: SubagentActivationSpec & { childId: SessionId }):
    Promise<SubagentActivation & { messageId: MessageId }>          // 保留 id 的本地子 agent
ctx.subagents.getProvider(name: string): SubagentProvider | undefined
ctx.subagents.registerProvider(provider: SubagentProvider): () => void
ctx.subagents.rootOf(caller: Agent): Agent
ctx.subagents.namesOf(agent: Agent): SubagentMemberNames
ctx.subagents.sendMessage(sender: Agent, targetId: SessionId, content: ContentBlock[], options: {signal}): Promise<...>
ctx.subagents.interrupt(targetSessionId, authority: {kind:'user'} | {kind:'ancestor'; agent: Agent}): void
ctx.subagents.listDescendants(rootSessionId, signal?): Promise<SubagentDescendantListEntry[]>
ctx.subagents.waitForTreeWork(root: Agent): Promise<boolean>
ctx.subagents.resolveMaxDepth(configured?: number | 'provider-managed'): number | undefined

// Config 默认值：maxDepth = 1，maxActiveSubagents = 8

interface SubagentActivationSpec {          // = Omit<SubagentStartRequest,'label'|'signal'> & {...}
  provider: string                          // 'spawn' | 'fork'
  label: string                             // 必填：短任务标签，进父目录
  name?: string                             // 1-32 位小写字母/数字/连字符，字母开头，不得是 'lead'；省略则取第一个空闲 agent-N
  childId?: SessionId                       // 仅本地 provider
  signal: AbortSignal                       // 必填
  delivery: 'parent' | 'caller'             // 必填
  // 以下来自 SubagentStartRequest：
  prompt: ContentBlock[]                    // 必填：喂给子 agent 的 user 消息
  parent: Agent                             // 必填：必须是「存活且已注册」的同一个 Agent 实例
  cwd?: string                              // 相对路径按父 agent 当前目录解析
  agentPreset?: string                      // 需要 provider.capabilities.agentPreset && !inheritsParentContext
  agentOptions?: AgentOptions               // provider/model/reasoningEffort/maxTokens 覆盖，合并到父 route 之上
  outputSchema?: ObjectJsonSchema           // 结构化输出（provider.capabilities.outputSchema）
  maxDepth?: number                         // 绝对深度上限（capabilities.depthLimit）
}

interface SubagentActivation {
  childId: SessionId
  name: string                              // 模型可见名（root 为 'lead'，否则斜杠路径或 session id）
  messageId?: MessageId
  result: Promise<SubagentResult>           // teardown 后 settle；capture 失败会 reject
  dispose(): Promise<void>                  // 只停止/释放这一个 activation
}

interface SubagentResult {
  output: readonly ContentBlock[]           // 子 agent 最后一条非空 assistant 消息的内容
  structured?: unknown                      // 只有请求了 outputSchema 且成功才有
  diagnostic?: string                       // 非 completed 时的失败细节（≤4096 字节）
  stopReason: 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'
}
```

**最小可用代码**：
```js
/** 跑一个「真子 agent」；planner 用 §1 的 llmOnce，coder/reviewer 用这个。 */
async function runChild(ctx, { parent, prompt, label, name, agentOptions, outputSchema, timeoutMs = 600_000 }) {
  const signal = AbortSignal.timeout(timeoutMs)
  const activation = await ctx.subagents.startActivation({
    provider: 'spawn',                 // 内置名：'spawn'（全新上下文）或 'fork'（继承父会话已完成轮次）
    label,
    ...(name === undefined ? {} : { name }),
    prompt: [{ type: 'text', text: prompt }],
    parent,                            // 见下「parent 从哪来」
    signal,
    delivery: 'caller',                // 只把结果返回给我，不往父会话塞消息
    ...(agentOptions === undefined ? {} : { agentOptions }),
    ...(outputSchema === undefined ? {} : { outputSchema }),
  })
  try {
    const result = await activation.result
    const text = result.output.filter(b => b.type === 'text').map(b => b.text).join('')
    return { text, stopReason: result.stopReason, structured: result.structured, diagnostic: result.diagnostic, childId: activation.childId }
  } finally {
    await activation.dispose()
  }
}
```
`parent` 的三个来源（按推荐顺序）：
```js
// A. 工具体内（最可靠，官方 cookbook 明示 exec.agent 可用于此类异步通知）
async execute(args, exec) { const parent = exec.agent /* Agent | undefined */ }

// B. 在 agent 的 initiator 作用域内（agent-loop 用 agents.withInitiator 包裹整轮）
const parent = ctx.agents.requireInitiator()      // 没有 initiator 时抛错

// C. 从 web 路由等「无 agent」上下文里挑一个存活 agent
const parent = ctx.agents.get(sessionId) ?? ctx.agents.list()[0]
```
**能力对照**：`spawn` → `{agentOptions:true, agentPreset:true, outputSchema:true, depthLimit:true}`，`inheritsParentContext=false`；`fork` → `agentPreset:false`，`inheritsParentContext=true`。

**来源**：
- `@deepseek-ai/dsh-subagent/src/types.ts:29-46`（`SubagentActivationSpec`）、`:49-66`（`SubagentActivation`）、`:144-191`（`SubagentStartRequest`）、`:260-286`（`SubagentResult`）、`:321-364`（`SubagentProvider`）
- `@deepseek-ai/dsh-subagent/src/index.ts:196-197`（`maxDepth=1`、`maxActiveSubagents=8` 默认）、`:252-292`（`startActivation` + `UNAUTHORIZED` 校验 `agents.get(parent.id) !== parent`）、`:522-541`（`registerProvider`）、`:548-550`（`getProvider`，**无 list 方法**）
- `@deepseek-ai/dsh-subagent-spawn-in-process/src/index.ts:17,29,57-58`（`providerName` 默认 `'spawn'`）
- `@deepseek-ai/dsh-subagent-fork-in-process/src/index.ts:34-36`（默认 `'fork'`）
- `@deepseek-ai/dsh-base/cordis.patch.yml:374-382`（`providerName: spawn` / `fork` 的实际挂载）
- `@deepseek-ai/dsh-agent/src/index.ts:246,314,327,580,588`（`AgentRegistry`：`currentInitiator()` / `requireInitiator()` / `get()` / `list()`）
- `@deepseek-ai/dsh-agent-loop/src/agent.ts:256`（`this.loopCtx.agents.withInitiator(this, () => this.kick())` —— 整轮都在 initiator 作用域内）
- `@deepseek-ai/dsh-tools/src/contracts.ts:188`（`ToolExecutionInput.agent?: Agent`）、`@deepseek-ai/dsh/docs/cookbook/adding-a-tool.md:50`（“Use `exec.agent` for async notifications”）

**置信度**：`源码确认`（`exec.agent` 字段、provider 名、`delivery` 语义、`startActivation` 校验、默认值）；`推断`（“工具体内 `requireInitiator()` 一定返回调用者” —— 机制上成立，但未逐行追踪工具执行是否在 `withInitiator` 内；插件里请优先用 `exec.agent`）

---

## 3. `ctx.tools.register` —— 注册模型可见工具

**结论**：`ToolDefinition` **强制要求 `output` 声明**（`{schema, render}`）—— 只有 `{name, description, parameters, execute}` 是**不合法**的。日常写法是用 `defineTool({...})` 包一层，它会把你写的 `parameters` DSL 编译成 JSON Schema、校验参数、校验返回值、把 `throw` 转成 `isError` 结果。

**确切签名**：
```ts
// 服务名：'tools'；inject: ['tools']
ctx.tools.register(definition: ToolDefinition, options?: ToolRegistrationOptions): () => void
// 返回 disposer；注册本身是 effect-scoped（插件卸载即注销）

interface ToolRegistrationOptions { when?: (ctx: {agent, modelSelection, signal}) => boolean | Promise<boolean> }

interface ToolDefinition extends ToolSchema {      // ToolSchema = {name, description, parameters: Record<string,unknown>, deferLoading?}
  output: {                                        // 必填
    schema: JsonSchemaNode                         // 规范返回值的 JSON Schema（defineTool 里用 ValueSchemaSpec 写）
    render(args: unknown, value: JsonValue): ContentBlock[]
    presentationMeta?(args, value): JsonValue
  }
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>   // 只返回 output.schema 声明的值
  projectContent?(exec, result): ContentBlock[] | undefined
  finalizeContent?(exec, result): ContentBlock[] | undefined
  timeoutMs?: number
  isConcurrencySafe?(args: unknown): boolean
  presentCall?(args: unknown): ToolCallView | undefined
  presentResult?(args: unknown, result: ToolResult): ToolResultView | undefined
}

interface ToolRunContext extends ToolExecution {   // = {callId, rootCallId, name, arguments, agent?, toolSet?, parent?, signal, token}
  deferContext(context: UserMessage): void
  concludeTurn(): void
}

// defineTool 的入参（唯一推荐写法）
defineTool<const S extends ParameterSchemaSpec, const O extends ValueSchemaSpec>(options: {
  name: string
  description: string
  parameters: ParameterSchemaSpec
  output: { schema: ValueSchemaSpec; render(args, value): ContentBlock[]; presentationMeta?(args, value): JsonValue }
  execute(args, exec): Promise<inferred-value>
  timeoutMs?; isConcurrencySafe?; presentCall?; presentResult?; deferLoading?
}): ToolDefinition
```

**`parameters` 是 DSL，不是裸 JSON Schema**（这是最容易踩的坑）：
```ts
// 正确：扁平属性表，隐式 open object 根；required 写在属性上
parameters: {
  topic:  { type: 'string', required: true, description: '研究主题' },
  rounds: { type: 'number', description: '迭代轮数' },      // 可选
  modes:  { type: 'array', items: { type: 'string', enum: ['fast','deep'] } },
  nested: { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false },
}
// 错误：parameters: { type:'object', properties:{...}, required:['topic'] }
```

**最小可用代码**：
```js
import { defineTool } from '@deepseek-ai/dsh-tools'

export const inject = ['tools', 'subagents', 'llm']

ctx.tools.register(defineTool({
  name: 'virtual_lab_run',
  description: 'Run the virtual-lab multi-agent research workflow for a topic and stream progress to the UI card.',
  parameters: {
    topic:      { type: 'string', required: true, description: 'Research topic' },
    iterations: { type: 'number', description: 'Max refinement rounds (default from config)' },
  },
  output: {
    schema: {
      type: 'object',
      properties: {
        runId:   { type: 'string' },
        summary: { type: 'string' },
        gates:   { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    // render 把规范值投影成模型可见内容
    render: (_args, value) => [{ type: 'text', text: `[${value.runId}] ${value.summary}\nGates: ${value.gates.join(', ')}` }],
  },
  async execute(args, exec) {
    // 参数已被 defineTool 校验并冻结；exec.signal 必须遵守
    const parent = exec.agent                       // Agent | undefined（见 §2）
    const run = await startLabRun(ctx, { ...args, parent, signal: exec.signal })
    return { runId: run.id, summary: run.summary, gates: run.gates }   // 必须匹配 output.schema
  },
}))
```
**错误处理**：`execute` 里 `throw` 任何东西 → 工具结果 `isError: true`，模型可见文本来自错误消息（`Error: ` 信封由 executor 加）；返回值不匹配 `output.schema` 也会变成 `INVALID_TOOL_OUTPUT` 失败。要中止：抛 `AbortError` 或让 `exec.signal` 的 reason 传播，会被记成 `TOOL_ABORTED`。

**来源**：
- `@deepseek-ai/dsh-tools/src/contracts.ts:17-24`（`ToolOutputDefinition`）、`:27-103`（`ToolDefinition` 全字段）、`:152-165`（`ToolResult {content,isError,meta}`）、`:175-203`（`ToolExecutionInput.agent?`）、`:245-262`（`ToolRunContext`）
- `@deepseek-ai/dsh-tools/src/index.ts:128`（`register(definition, options)`）、`:316`（`schemas()`）
- `@deepseek-ai/dsh-tools/src/schema.ts:555`（`export function defineTool`）、`:86-107`（`ValueSchemaSpec` / `ParameterSchemaSpec`）、`:12-22`（注解键：description/title/default/examples）
- `@deepseek-ai/dsh/docs/cookbook/adding-a-tool.md:9-37`（最小形状）、`:43-50`（execute 契约）
- `@deepseek-ai/dsh/docs/user/develop/basic/tool.md:11-34`

**置信度**：`源码确认`

---

## 4. `ctx.subprocess` —— 跑命令并收集 stdout/stderr/exit code

**结论**：`ctx.subprocess.spawn(spec)` 同步返回 handle；**这个 seam 不提供任何默认值**（`argv`、`cwd`、`stdio`、`graceMs` 都必须显式给）。collect 模式下用 `handle.collected.stdout.readFrom(0)` 按字节偏移读，`await handle.done` 拿 `{exitCode, signal}`；退出后 collect 结果依然可读。

**确切签名**：
```ts
// 服务名：'subprocess'；inject: ['subprocess']
ctx.subprocess.spawn(spec: SubprocessSpawnSpec): SubprocessHandle
ctx.subprocess.resolveExecutable(command: string, env?, signal?): Promise<string>   // PATH 解析/绝对路径校验
ctx.subprocess.terminalEnvironment(signal?): Promise<{platform:'posix'|'windows', defaultShell?}>
ctx.subprocess.spawnTerminal(spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle>  // PTY（本插件不需要）

interface SubprocessSpawnSpec {
  argv: readonly string[]          // argv[0] 是可执行文件；不被 shell 解释
  cwd: string                      // 必填，绝对路径
  stdio: {
    stdin: 'ignore' | 'pipe' | { data: string }
    stdout: 'pipe' | 'inherit' | SubprocessCollect
    stderr: 'pipe' | 'inherit' | SubprocessCollect
    control?: 'pipe'
  }
  graceMs: number                  // 必填，正有限毫秒数（终止/排空宽限）
  signal?: AbortSignal             // 触发即开始终止托管进程组
  env?: NodeJS.ProcessEnv          // 显式增量环境，合并到「已清洗的父环境」之上
}

interface SubprocessCollect {
  maxBytes: number                 // 内存上限，溢出保留**尾部**
  spill?: { maxBytes: number }     // 可选全量落盘文件
}

interface SubprocessHandle {
  stdin: Writable | undefined      // 仅 stdin:'pipe'
  stdout: Readable | undefined     // 仅 stdout:'pipe'
  stderr: Readable | undefined
  control: Duplex | undefined
  collected: { stdout?: SubprocessOutputReader; stderr?: SubprocessOutputReader }   // collect 模式
  done: Promise<SubprocessOutcome>                        // { exitCode: number|null, signal: Signals|null }
  terminate(): void
  waitForExit(signal?: AbortSignal): Promise<boolean>
}

interface SubprocessOutputReader {
  readFrom(fromByte: number): { text: string; nextOffset: number; lossy: boolean; spillPath?: string }
}
```

**最小可用代码**（跑校验命令）：
```js
/** 跑一条命令，返回 { code, stdout, stderr, timedOut } */
async function runCommand(ctx, { argv, cwd, timeoutMs = 120_000 }) {
  const signal = AbortSignal.timeout(timeoutMs)
  const handle = ctx.subprocess.spawn({
    argv,                                   // 例：['node','--version'] 或 ['cmd','/c','npm test']
    cwd,                                    // 绝对路径
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: 256 * 1024, spill: { maxBytes: 8 * 1024 * 1024 } },
      stderr: { maxBytes: 64 * 1024 },
    },
    graceMs: 5_000,
    signal,
  })
  let outcome
  try {
    outcome = await handle.done
  } finally {
    await handle.waitForExit().catch(() => false)   // 等托管范围真正清空
  }
  const out = handle.collected.stdout?.readFrom(0)
  const err = handle.collected.stderr?.readFrom(0)
  return {
    code: outcome.exitCode,                        // null = 被信号杀掉
    killedBy: outcome.signal,
    stdout: out?.text ?? '',
    stderr: err?.text ?? '',
    // readFrom 的返回只有 { text, nextOffset, lossy, spillPath }，**没有** truncated 字段
    truncated: out?.lossy === true || err?.lossy === true,
    spillPath: out?.spillPath ?? err?.spillPath,
    timedOut: signal.aborted,
  }
}
```
**注意**：
- 不经 shell 解释 → `npm test` 这种要写成 `['cmd','/c','npm test']`（Windows）或 `['sh','-lc','npm test']`。
- `resolveExecutable('node')` 可以在 spawn 前做 PATH 解析并按需报错。
- 子环境会被清洗：名字匹配 `/KEY|PASSWORD|SECRET|TOKEN/i` 以及所有 `DSH_*` 默认不下传；确实要传就显式放进 `env`。

**来源**：
- `@deepseek-ai/dsh-subprocess/src/types.ts:77-107`（`SubprocessSpawnSpec`）、`:22-52`（`CollectedOutput`/`SubprocessCollect`）、`:116-121`（`SubprocessOutcome`）、`:142-159`（reader/collected）、`:169-196`（`SubprocessHandle`）
- `@deepseek-ai/dsh-subprocess/src/index.ts:89-93`（`Context.subprocess`）、`:124-170`（抽象服务与语义）、`:54,73-87`（`SENSITIVE_ENV_PATTERN` / `scrubbedParentEnv`）

**置信度**：`源码确认`

---

## 5. 持久化 —— 能不能直接用 `node:fs`？

**结论**：**能**。Host 插件就是跑在宿主 Node 进程里的普通 ESM 模块，`import fs from 'node:fs'` / `import { writeFile } from 'node:fs/promises'` 完全可用，**不必**走 `ctx.storage`。asar 里大量 shipped 插件就是这么干的（含**写**操作）。`ctx.storage` 是给「需要按 form 挂载的领域数据 / backend 抽象」用的，不是文件 I/O 的必经通道。

**最小可用代码**：
```js
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const dir = path.join(process.env.DSH_HOME ?? os.homedir(), '.dsh', 'virtual-lab')  // 或直接用 config.dataDir
await mkdir(dir, { recursive: true })
const file = path.join(dir, 'runs.json')
const state = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'))
await writeFile(file, JSON.stringify(state, null, 2), 'utf8')
```

**证据（shipped 插件里的真实 `node:fs` 用法）**：
- 写：`@deepseek-ai/dsh-anonymous-user-id/src/index.ts:20`（`mkdirSync, readFileSync, writeFileSync`）
- 写：`@deepseek-ai/dsh-atomic-write/src/index.ts:15`（`lstat, mkdir, readFile, rename, rm, writeFile`——推荐用它做原子写）
- 写：`@deepseek-ai/dsh/src/profile-boot.ts:13`、`@deepseek-ai/dsh/src/startup-diagnostics.ts:4`
- 读：`@deepseek-ai/dsh-app-boot/src/package-meta.ts:3`、`@deepseek-ai/dsh-config-editor/src/index.ts:2`、`@deepseek-ai/dsh-client-modules/src/index.ts:31`
- `ctx.storage` 存在但形态不同：`@deepseek-ai/dsh-storage/src/index.ts:44-54`（`Storage extends Service`，`super(ctx,'storage')`，按 `StorageForms` 挂载 `ctx.storage.<form>`），是 backend registry 而非文件 API。

**注意（`推断`）**：DSH 的文件沙箱/权限策略约束的是**工具**的 I/O，不是插件宿主代码；插件里直接写盘会绕过这些策略，所以路径要来自 `config` 且默认落在 profile/用户目录，别写进 asar 或安装目录。

**置信度**：`源码确认`（可用性与先例）；`推断`（“绕过 sandbox”这一点未逐行验证）

---

## 6. `ctx.webServer.register` —— 把运行状态以 JSON 喂给浏览器卡片

**结论**：可行。两种路由形态：`handler`（Node 原生 `IncomingMessage/ServerResponse`，shipped 插件里最常见的 JSON 写法）与 `resource`（Fetch 风格 `(request, peer) => Promise<Response>`，**只回答 GET/HEAD**，其它方法 405）。要 `kind:'prefix'` + `resource` 返回 `new Response(JSON.stringify(...), {headers})` **完全支持**（宿主用 `writeResponse` 把 Fetch `Response` 逐块写回 socket）。

**确切签名**：
```ts
// 服务名：'webServer'；inject: ['webServer']（或用 ctx.inject(['webServer'], cb) 延迟挂载）
ctx.webServer.register(route: WebRoute | WebResourceRoute): () => void

type WebRouteKind = 'exact' | 'prefix'      // exact 精确匹配；prefix 匹配 p 以及 p/<anything>

interface WebRoute {                        // Node 风格
  kind: WebRouteKind
  path: string                              // 绝对路径，**末尾不带斜杠**
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

type WebResource = (request: Request, peer?: PeerScope) => Promise<Response>

interface WebResourceRoute {                // Fetch 风格
  kind: WebRouteKind
  path: string                              // 绝对路径，末尾不带斜杠
  resource: WebResource
}

// 其它相关（可选）
ctx.webServer.registerUpgrade(route: WebUpgradeRoute): () => void
ctx.webServer.registerFallback(fallback): () => void
ctx.webServer.readResource(request: Request, peer: PeerScope): Promise<Response>   // 进程内读，不走 HTTP
```
匹配顺序：**exact → 最长 prefix → fallback**。`resource` 只接受 `GET, HEAD`（`RESOURCE_METHODS = 'GET, HEAD'`），其它方法直接 405。

**最小可用代码**（推荐的 prefix + resource JSON GET）：
```js
export const inject = ['webServer']

const API_PREFIX = '/virtual-lab/api'      // 绝对路径，无尾斜杠

export function apply(ctx, config) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    resource: async (request) => {
      const url = new URL(request.url)
      if (request.method !== 'GET') {
        return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
      }
      const runId = url.searchParams.get('runId')
      const payload = runId === null ? listRuns() : (getRun(runId) ?? { error: 'not-found' })
      return new Response(JSON.stringify(payload), {
        status: runId !== null && payload.error === 'not-found' ? 404 : 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      })
    },
  }), 'virtual-lab: GET ' + API_PREFIX + '/*')
}
```
**等价写法（Node 风格，shipped 插件主流）**：
```js
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}
ctx.effect(() => ctx.webServer.register({
  kind: 'exact', path: '/virtual-lab/api/runs',
  handler: async (req, res) => {
    if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('allow', 'GET'); res.end(); return }
    sendJson(res, 200, { runs: listRuns() })
  },
}), 'virtual-lab: GET /virtual-lab/api/runs')
```

**来源**：
- `@deepseek-ai/dsh-host-webserver/src/index.ts:48-74`（`WebRouteKind` / `WebRoute` / `WebResource` / `WebResourceRoute`）、`:445`（`register`）、`:291-292`（仅 GET/HEAD）、`:308-330`（`writeResponse`：把 Fetch `Response` 写到 Node res）、`:500-509`（`readResource`）、`:655-665`（最长 prefix 胜出）
- 真实 prefix+resource 用法：`@deepseek-ai/dsh-client-modules/src/index.ts:703-708`
  （`webCtx.webServer.register({ kind: 'prefix', path: PLUGIN_ROUTE, resource: request => this.fetchBundle(request) })`）
- 真实 exact+handler JSON 用法：`@deepseek-ai/dsh-host-open-in-app/src/index.ts:193-204`（`sendJson` 定义在 `:92-97`，路径常量在 `@deepseek-ai/dsh-host-open-in-app/src/shared.ts:11-26`）
- 真实 prefix+handler 用法：`@deepseek-ai/dsh-host-open-in-app/src/index.ts:206-239`、`@deepseek-ai/dsh-experimental-inspector/src/host/plugin.ts:94-117`

**置信度**：`源码确认`

---

## 7. Client 能否 fetch Host 路由？需要鉴权吗？

**结论**：能，而且就是**同源相对路径 + 裸 `fetch()`**，不需要额外鉴权头，也不需要 cookie/secret。浏览器里的 client 模块与 Host web server 同源；你自己 `webServer.register` 的路由**不经过** `/api` 那套鉴权闸门（那套只包住 `/api` 前缀）。

**确切事实**：
- 客户端拿相对路径：Host/Client 共享常量，Host 侧 `'/open-in-app/apps'`，浏览器侧 `OPEN_IN_APP_APPS_ROUTE = '/open-in-app/apps'.slice(1)`（去掉前导 `/`）。
- `/api` 前缀由 `@deepseek-ai/dsh-client-connection` 用 `connection.admit(req)` 亲自接管并鉴权（401/403）；**自定义前缀不在其中**。
- 想让自定义路由也做信任检查，Node 风格 handler 里可调 `ctx.connection.requestRejection(req): 401|403|undefined`（shipped 插件 `host-open-in-app` 就这么自保；服务名是 `'connection'`，由 `dsh-client-connection` 的 host 半边提供，它用 `Reflect.get(ctx,'connection')` 取以避免依赖浏览器侧类型）。

**最小可用代码（Client 半边）**：
```js
// client.js 里，相对路径即可（同源）
const API = 'virtual-lab/api'          // 注意：不要写前导 '/' 更稳，等价用法见下

async function fetchStatus(runId, signal) {
  const url = `/${API}/status?runId=${encodeURIComponent(runId)}`
  const response = await fetch(url, { signal })            // 无需 headers / credentials
  if (!response.ok) throw new Error(`status ${response.status}`)
  return response.json()
}

// 轮询示例
function useRunStatus(runId) {
  const [state, setState] = React.useState(null)
  React.useEffect(() => {
    if (!runId) return
    const abort = new AbortController()
    let alive = true
    const tick = async () => {
      try { const next = await fetchStatus(runId, abort.signal); if (alive) setState(next) } catch {}
    }
    void tick()
    const timer = setInterval(tick, 1000)
    return () => { alive = false; clearInterval(timer); abort.abort() }
  }, [runId])
  return state
}
```

**证据链（shipped 插件，端到端）**：
- 路径常量：`@deepseek-ai/dsh-host-open-in-app/src/shared.ts:11-26`（`/open-in-app/apps` → `OPEN_IN_APP_APPS_ROUTE = ...slice(1)`）
- Host 注册：`@deepseek-ai/dsh-host-open-in-app/src/index.ts:193-204`（`kind:'exact'` + `sendJson`），并用 `connectionOf(ctx).requestRejection(req)` 自保（`:80-90,186-191`）
- Client 取用：`@deepseek-ai/dsh-client-ui-open-in-app/src/client/controller.ts:103-107`
  （`const response = await this.fetcher(OPEN_IN_APP_APPS_ROUTE, {...})` → `await response.json()`；默认 fetcher 就是 `(input, init) => fetch(input, init)`）
- 图标 URL 直接拼相对路径：`@deepseek-ai/dsh-client-ui-open-in-app/src/client/index.ts:113`、`session-open-with.ts:35`
- 对照组（`/api` 是需要鉴权的 Remote RPC，而非自定义路由）：`@deepseek-ai/dsh-client-ui-deliverables/src/presented.ts:10`（`PRESENT_HOST_PATH = '/api/present.host'`）+ `client/present-open.ts:114`；鉴权实现在 `@deepseek-ai/dsh-client-connection/src/index.ts:141-165`
- 信任检查 API：`@deepseek-ai/dsh-client-connection/src/rpc.ts:233`（`requestRejection`）；取用方式：`@deepseek-ai/dsh-host-open-in-app/src/index.ts:78-86`（`Reflect.get(ctx,'connection')`，服务名 `'connection'`）

**置信度**：`源码确认`

---

## 8. Client 半边：`slots.register` / `locale.register` / `locale.bind`

**结论**：
- 外壳必须是 `window.__ModuleLoader__.load({ id, factory(require) { ... return { inject, apply } } })`，`id` **必须等于 package name**（否则报 `loaded without registering "<id>" via __ModuleLoader__.load`），依赖用 `require('react')` 之类取。
- 注册 slot：`ctx.slots.register({ name, key?, id?, locale?, inject?, priority?, label?, order?, select? }, Component)`；**keyed slot（如 `tool.call.toolview`）用 `key` 选中具体 cell，`id` 是 hoc/list 条目的身份，两者不同**。
- 官方推荐先用 `ctx.slots.inject(slotName, () => ctx.slots.register(...))` 等到宿主声明了该 slot 再注册；直接 `register` 一个未声明的目标会抛错。
- 文案：`ctx.locale.register(ns, { en, zh, ... })` 或 `ctx.locale.register(ns, locale, dict)`，然后 `const t = ctx.locale.bind(ns)`。

**确切签名**：
```ts
// 服务名：'slots'（客户端 cordis context）
ctx.slots.register(options: {
  name: string                                    // SlotMap 里的 slot 键
  key?: string                                    // keyed slot 的入口 key（tool.call.toolview → 工具名）
  id?: string                                     // hoc/list 条目身份
  order?: number
  label?: string
  priority?: number                               // single/list/keyed/hoc 的遮蔽秩，chain 的选举序
  locale?: string                                 // 声明的字典命名空间（renderer 会合成 `t` 座位）
  inject?: (...args) => Record<string, unknown>   // 注入面
  children?: Record<string, SlotSpec>             // 声明子 slot（只有渲染它的组件该做）
  select?: (owner) => unknown                     // chain slot 的路由选择器
  store?: StoreDecl
}, component: unknown): () => void                // 返回 disposer（内部走 ctx.effect）

ctx.slots.inject(slotName: string, callback: () => (() => void) | Iterable<() => void>): () => void

// 服务名：'locale'
ctx.locale.register(ns: string, locale: string, dict: Record<string,string>): () => void
ctx.locale.register(ns: string, localeOrDicts: string | Record<string, Record<string,string>>, dict?: ...): () => void
ctx.locale.bind(ns: string): Translate            // t('key') → string
```

**最小可用 Client 半边（可直接粘，对齐本仓库现有 client.js）**：
```js
window.__ModuleLoader__.load({
  id: '@local/virtual-lab',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'virtualLab'
    const DICT = {
      en: { title: 'Virtual Lab', running: 'Running', done: 'Done' },
      zh: { title: '虚拟研究所', running: '运行中', done: '完成' },
    }

    function Card({ call }) {
      // keyed slot 的组件会拿到 owner 的 props（含 tool call 的 args/结果，形状随 slot 声明）
      const [state, setState] = React.useState(null)
      return h('div', { className: 'vl-card' },
        h('div', { className: 'vl-card__title' }, 'Virtual Lab'),
        h('pre', null, JSON.stringify(state, null, 2)))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'virtual-lab: dictionaries')
        const t = ctx.locale.bind(NS)

        // keyed slot：key = 工具名（必须与 Host 侧 tool name 一致）
        ctx.slots.inject('tool.call.toolview', () =>
          ctx.slots.register(
            { name: 'tool.call.toolview', key: 'virtual_lab_run', locale: NS },
            Card,
          ))
      },
      Card,
    }
  },
})
```
**注**：`locale` 选项会给组件合成 `t` 座位；也可以自己 `ctx.locale.bind(NS)` 拿到 `t` 后通过 `inject` 面传给组件（shipped 插件两种都常见，见 `dsh-client-ui-action-cards/src/client/mount.ts:47-62`）。

**来源**：
- 外壳（真实构建产物）：`@deepseek-ai/dsh-client-ui-brand-official/lib/client.js` 首行
  `window.__ModuleLoader__.load({id:`@deepseek-ai/dsh-client-ui-brand-official`,factory:require=>{...return module.exports}});`，
  资源用 `require.asset(...)`
- 契约：`@deepseek-ai/dsh-client-modules/src/client/system.ts:155,224,377`（"loaded without registering" 错误文案）、`@deepseek-ai/dsh/docs/subsystems/client-modules.md:94,104`
- 注册选项全字段：`@deepseek-ai/dsh-client-ui-renderer/src/client/registry.ts:84-100`（`ErasedRegisterOptions`）、`:209`（`inject`）、`:740-747`（`register` 走 `ctx.effect`）
- 真实 keyed slot：`@deepseek-ai/dsh-client-ui-action-cards/src/client/mount.ts:60-62`
  （`{ name: 'tool.call.toolview', key: 'propose_action', locale: 'actionCards' }`）
- 真实 hoc id 用法：`@deepseek-ai/dsh-client-ui-brand-official/src/client/index.ts:17-26`（`{name:'conversation.hero.frame', id:'pixel-whale'}`）
- locale：`@deepseek-ai/dsh-client-locale/src/client/index.ts:403-404`（两个重载）、`:459-460`（`bind`）、`:586-587`（批式 register 用法）
- slot 语义（keyed/cardinality/priority）：`@deepseek-ai/dsh/docs/subsystems/slots.md:27,62,69,226-230`

**置信度**：`源码确认`（注册选项字段、wrapper 形状、locale 重载、keyed 用法）；`推断`（`tool.call.toolview` 组件收到的具体 props 形状随该 slot 的声明而定，未逐一展开）

---

## 9. 坑与不可用（实测记录）

1. **`ProcessStartInfo.ArgumentList` 在本机不存在**。本机 `pwsh` 实际是 **Windows PowerShell 5.1 / Desktop**（`$PSVersionTable.PSVersion = 5.1.26100.9818`），而 `ArgumentList` 是 .NET Core 2.1+ 的属性 → 任务描述里的模板会报 `不能对 Null 值表达式调用方法`。**可用替代**：`$start.Arguments = '"' + $a + '" "' + $b + '"'`（字符串拼接），或干脆把要执行的代码放进**环境变量**再 `-e "eval(Buffer.from(process.env.__CODE_B64,'base64').toString('utf8'))"`，彻底绕开引号地狱（本报告即此法，见附录）。
2. **`DSH_INSTALL_DIR` 在本机 shell 里是空的**（`Test-Path` 为 False），`DSH_NODE_EXECUTABLE` 有值。必须自己拼锚点路径。
3. **拿 Windows PowerShell / node 直接 `Test-Path` asar 内部路径返回 False**：asar 是一个文件，只有 Electron 的 asar-aware `fs` 能穿透。任何“原生 grep/ls/cat”都看不到里面。
4. **asar 里没有 `.d.ts`**：`package.json#exports` 的 `types` 指向 `lib/types/*.d.ts`，但实际只打包了 `lib/types/*.js`。**类型契约请读 `src/*.ts`**（每个包都带 `src`，且 `exports["./src/*"]` 可解析）。
5. **`ctx.llm` 没有 `complete()` / `chat()` / `generate()`**。只有 `stream()`（和更底层的 `prepareCall()`）。任何声称 `ctx.llm.complete(...)` 的资料都是错的。
6. **`GenerateOptions.purpose` 不是自由字符串**：必须先 `declare module '@deepseek-ai/dsh-llm/types' { interface LlmRequestPurposeMap { 'my-purpose': true } }` 做 module augmentation。插件是纯 JS 就**别传 `purpose`**。
7. **subagent provider 名字对不上（直接影响本仓库现有配置）**：`dsh-plugin-virtual-lab/cordis.patch.yml` 里写的是 `subagentProvider: 'local'`，但内置 provider 只注册了 `spawn` / `fork` → 运行时会抛 `SubagentError: no subagent provider registered for "local"`（`code: NO_PROVIDER`）。改成 `'spawn'`，或让 config 默认 `'spawn'` 并 `ctx.subagents.getProvider('spawn')` 兜底。
8. **没有 provider 枚举 API**：`ctx.subagents` 只有 `getProvider(name)`，没有 `listProviders()`；只能用 `subagent/provider-added` 事件做被动感知。
9. **`startActivation` 的强约束**：`signal`、`label`、`prompt`、`parent`、`delivery` 全部必填；`parent` 必须是 `ctx.agents.get(parent.id) === parent` 的**同一个存活实例**，否则 `UNAUTHORIZED`；`maxDepth` 默认 **1**（所以深度 1 的子 agent 不能再开子 agent）；并发默认 `maxActiveSubagents = 8`（超过抛 `ACTIVATION_LIMIT_REACHED`）。
10. **`delivery` 语义容易误用**：`'parent'` 会把子 agent 的收尾消息投递给父 agent（模型可见）；插件自动编排要用 `'caller'`。
11. **`ToolDefinition` 必须有 `output`**：`{name, description, parameters, execute}` 少了 `output: {schema, render}` 在类型和运行期都不成立；`defineTool` 就是帮你补齐并用 `output.schema` 校验 `execute` 返回值。
12. **`parameters` 不是 JSON Schema**：它是 `ParameterSchemaSpec`（扁平属性表，隐式 open object 根，`required: true` 写在每个属性上）；对象根必须显式写 `additionalProperties`（`ObjectValueSchemaSpec` 里是必填字段）。
13. **`webServer` 的 `resource` 只回答 GET/HEAD**，其它方法是 405；`path` 必须绝对且**无尾斜杠**；`prefix` 的语义是「等于 p 或以 `p/` 开头」，匹配时最长前缀胜。
14. **自定义路由不受 `/api` 鉴权保护**：`client-connection` 只把 `/api` 前缀纳入 `connection.admit()`。若要自保，Node 风格 handler 里用 `ctx.connection.requestRejection(req)`；否则任何能访问该端口的客户端都能读。
15. **`@deepseek-ai/dsh-client-ui-slots` 在 asar 里没有独立目录**（`fs.existsSync` 为 false，虽然 `dsh-client-ui-renderer` 里 `import ... from '@deepseek-ai/dsh-client-ui-slots'`）。别去那里找类型；读 `dsh-client-ui-renderer/src/client/registry.ts` 的 `ErasedRegisterOptions` 等价。
16. **slot 目标必须先被声明**：对未声明的 slot 直接 `register` 会在 load 期抛错；官方做法是 `ctx.slots.inject(name, () => ctx.slots.register(...))`（shipped 插件清一色这么写）。
17. **`__ModuleLoader__.load` 的 `id` 必须等于包名**：client-modules 用 `id` 做 factory 到达校验，不匹配直接报 `loaded without registering "<id>"`。客户端 bundle 从 `/plugins/<pkg>/client.js` 取，`require.asset('plugins/<pkg>/assets/...')` 解析包内资源。
18. **文档里的 `packages/...` 相对链接在 asar 内是死链**（如 `../../../packages/client/...`），只有 `@deepseek-ai/*` 真实存在，docs 落在 `@deepseek-ai/dsh/docs/`。
19. **`dsh-subagent` 的 `SubagentResult.output` 取不到“子 agent 说了什么”之外的元数据**：没有 token 用量、没有工具调用记录；要更多信息只能读 `result.structured`（且需事先给 `outputSchema`）或订阅 `subagent/start` / `subagent/end` 事件。
20. **`subprocess` 无默认值**：漏写 `graceMs` / `stdio` / `cwd` 会直接无效或抛错；`argv` 不经 shell，Windows 上跑 `npm` 需 `['cmd','/c','npm ...']`。

---

## 附录：可复用的 asar 读取配方（PowerShell 5.1 实测可用）

```powershell
$script = @'
// 这里写你的 node 代码；process.env.__INSTALL_DIR 指向含 @deepseek-ai 的 node_modules
const fs = require('node:fs');
const path = require('node:path');
const scope = path.join(process.env.__INSTALL_DIR, '@deepseek-ai');
const lines = fs.readFileSync(path.join(scope, 'dsh-llm/src/index.ts'), 'utf8').split(/\r?\n/);
for (let i = 0; i < lines.length; i++) if (/stream\(options/.test(lines[i])) console.log((i+1) + ': ' + lines[i]);
'@
$installDir = 'C:\Users\24939\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules'
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script))
$evalExpr = "eval(Buffer.from(process.env.__CODE_B64,'base64').toString('utf8'))"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$start = [System.Diagnostics.ProcessStartInfo]::new($env:DSH_NODE_EXECUTABLE)
$start.Arguments = '"' + '-e' + '" "' + $evalExpr + '"'
$start.Environment['ELECTRON_RUN_AS_NODE'] = '1'
$start.Environment['__CODE_B64'] = $b64
$start.Environment['__INSTALL_DIR'] = $installDir
$start.UseShellExecute = $false
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$start.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$start.StandardErrorEncoding = [System.Text.Encoding]::UTF8
$process = [System.Diagnostics.Process]::Start($start)
$stderr = $process.StandardError.ReadToEndAsync()
$stdout = $process.StandardOutput.ReadToEnd()
$process.WaitForExit()
[Console]::Out.Write($stdout); [Console]::Error.Write($stderr.Result)
exit $process.ExitCode
```
- 列目录：`fs.readdirSync(dir)`；文件大小 `fs.statSync(f).size`（asar 内是真实大小，可用于「跳过 >200KB」）。
- 有界搜索：单进程内 `readdirSync` 递归 + `statSync` 过滤 + `readFileSync(f,'utf8')` 逐行 `RegExp`，**每个模式最多打 20-25 条命中**。本报告对 ~2600 个 `.ts/.tsx` 文件（约 20MB）做过一次全量模式扫描，单次往返即可完成，无需整树 dump。
- 一次 `-e` 里做多件事（多个包/多个模式）显著省往返；**别**把整个 `src/index.ts` 全量打印（55KB 的文件会淹没上下文）。
