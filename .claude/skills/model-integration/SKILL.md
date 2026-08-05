---
name: model-integration
description: 在 Rush 项目中集成 Model 平台 API（LLM / 多模态调用）。帮助用户配置环境变量、生成服务端调用代码、选择正确协议。触发："接入模型"、"调用 LLM"、"集成 AI API"、"model 平台"、"用 GPT"、"用 Claude API"、"AI 接口"、"图片生成"、"图像编辑"、"embedding"、"语音转文字"、"文字转语音"、"Responses API"、"多模态"
version: 0.2.3
license: MIT
author: kris
tags:
  - model
  - llm
  - api
  - ai-integration
user-invocable: true
argument-hint: "openai | anthropic | responses | image | audio | embedding | setup | streaming"
allowed-tools: Bash(*), Read, Edit, Write
---

# Model Integration — 在 Rush 项目中调用 LLM

帮助用户在 Rush 创建的项目（网站、应用）中集成公司 Model 平台的 LLM API。

## 平台基础信息

| 项目 | 值 |
|------|------|
| 平台站点 | https://model.zhenguanyu.com |
| OpenAI 兼容 Base URL | `https://model.zhenguanyu.com/v1` |
| Anthropic 兼容 Base URL | `https://model.zhenguanyu.com`（不加 /v1） |
| 密钥前缀 | `sk-mg-` |
| 模型列表 | https://model.zhenguanyu.com/console/models |

## 支持的协议

| 协议 | Endpoint | 鉴权 Header |
|------|----------|-------------|
| OpenAI Chat Completions | `POST /v1/chat/completions` | `Authorization: Bearer sk-mg-xxx` |
| Anthropic Messages | `POST /v1/messages` | `x-api-key: sk-mg-xxx` |

## Relay 能力选择表

用户提出需求时，先按下面的表选择接口。普通 Rush 应用只接入 `relay` 下的模型调用能力；不要把 user / token / approval / open 等后台管理接口混进本 skill。

| 用户需求 | 优先接口 | 调用方式 |
|---|---|---|
| 聊天、文本生成、流式输出、OpenAI SDK 最小接入 | `POST /v1/chat/completions` | OpenAI SDK / Vercel AI SDK / fetch |
| Claude / Anthropic Messages 形态 | `POST /v1/messages` | Anthropic SDK / fetch |
| o-series / codex / Responses API / reasoning 形态 | `POST /v1/responses` | OpenAI SDK responses 或 fetch |
| 查询可用模型、校验模型 ID | `GET /v1/models`, `GET /v1/models/{model}` | OpenAI SDK / fetch |
| Embedding、RAG、语义搜索、相似度 | `POST /v1/embeddings` | OpenAI SDK / fetch |
| 图片生成 | `POST /v1/images/generations` | OpenAI SDK images 或 fetch JSON |
| 图片编辑、局部重绘、传入参考图 | **按模型分三条，非单一接口**：OpenAI 系走 `POST /v1/images/edits`；Doubao 系走 `POST /v1/images/generations` 带 `image` 字段；**Gemini 系必须走原生 `POST /gemini/v1beta/models/{model}:generateContent`（图作 `inline_data`）** —— ⚠️ Gemini 走 generations+image 会静默无视输入图、只按文字重画，详见 `references/relay-multimodal.md`「图片编辑」 | OpenAI 系 `FormData` multipart；Doubao 系 fetch JSON；Gemini 系 fetch 原生 generateContent |
| 文字转语音 TTS | `POST /v1/audio/speech` | OpenAI SDK audio 或 fetch，返回音频二进制 |
| 语音转文字 STT | `POST /v1/audio/transcriptions` | `FormData` multipart |
| Gemini 原生 `generateContent` / `streamGenerateContent` | `POST /gemini/{path}` | fetch，高级场景 |
| 异步 image / video 任务 | `POST /v1/tasks/{kind}`, `GET /v1/tasks/{id}` | fetch，高级场景 |

当用户要接入图片、音频、embedding、Responses API、Gemini 原生协议或异步任务时，读取 `references/relay-multimodal.md`，再生成代码。

### 不纳入主线的接口

- `POST /v1/responses/compact` 是 Codex / 会话压缩特殊用途，普通 Rush 应用不要优先推荐。
- 非 `relay` 的 user / token / approval / open 管理接口不属于本 skill 的职责范围。
- OpenAPI 里部分 OpenAI 兼容接口只声明为 `type: object`。不要编造完整字段契约；可以使用 OpenAI 兼容协议的常见参数，并明确这些是兼容协议惯例。

### 协议是兼容层，模型不挑协议

平台网关把后端能力**双向**暴露到两个协议，同一个模型 ID 在两边都能调通，能力也都暴露得出来，**只是字段位/形态不同**：

| 能力 | OpenAI 协议字段位 | Anthropic 协议字段位 |
|---|---|---|
| 普通文本 | `choices[0].message.content` | `content[].text` |
| Tool 调用 | `choices[0].message.tool_calls[]`（function 形态）+ `finish_reason=tool_calls` | `content[].type=tool_use` 块 + `stop_reason=tool_use` |
| Reasoning（DeepSeek 等） | `choices[0].message.reasoning_content` + `usage.completion_tokens_details.reasoning_tokens` | `content[].type=thinking` 块 |
| Prompt cache（Claude） | `usage.prompt_tokens_details.{cached_tokens,cache_creation_tokens}`（**网关会自动 cache 大 system prompt**，不需要手动声明） | `system[].cache_control={type:ephemeral}` 显式声明 + `usage.cache_read_input_tokens` |

**协议选择标准**：

1. 如果团队已有 OpenAI SDK 代码、或想用任意模型 ID（包括 Claude / DeepSeek / Gemini）做最小改动接入 → **选 OpenAI Chat Completions**
2. 如果代码要原样消费 Anthropic 形态的 `content[]` 数组、`stop_reason`、`cache_control` 等 → **选 Anthropic Messages**

> 实测可参考：用 `claude-sonnet-4-6` 在 OpenAI 协议下传带 tools 的请求，会拿到完整 `tool_calls`；传大 system prompt（约 1200 tokens）会自动写 cache，第二次同 prompt 会自动命中 `cached_tokens`。这意味着**走 OpenAI 协议不会让你"丢能力"**，只是字段名换了。

## 工作流程

当用户想在项目中集成 Model 平台时，按以下步骤执行：

### Step 1：确认需求

询问或确认：
1. **哪个模型？** — 任何 `/v1/models` 列出的、密钥白名单内的模型 ID 都行。模型本身不绑协议（详见上文「协议是兼容层」）。
2. **代码已有协议偏好？**
   - 已有 OpenAI SDK 代码、想最小改动接入新模型 → OpenAI Chat Completions
   - 代码要按 Anthropic 形态消费 `content[]` 数组与 `stop_reason` → Anthropic Messages
   - 都没偏好 → 默认 OpenAI Chat Completions（与既有生态对齐）
3. **是否已有密钥？** — 没有则指引去 https://model.zhenguanyu.com 申请
4. **使用场景？** — 聊天对话 / 文本生成 / 流式输出 / Function Calling / Responses API / Embedding / 图片生成 / 图像编辑 / 语音转文字 / 文字转语音 / Gemini 原生协议 / 异步任务

> 拿不准模型 ID 是否在密钥白名单内，可以用 `curl -H "Authorization: Bearer sk-mg-xxx" https://model.zhenguanyu.com/v1/models` 拉一遍。

### Step 2：配置环境变量

在 Rush 项目中设置环境变量（不要硬编码密钥到代码中）：

**方式 A：通过 Rush 项目环境变量面板**（推荐）

告知用户在 Web Preview 面板 → 环境变量按钮中添加：

```
MODEL_API_KEY=sk-mg-用户的密钥
MODEL_BASE_URL=https://model.zhenguanyu.com/v1   # OpenAI 协议
# 或
MODEL_BASE_URL=https://model.zhenguanyu.com       # Anthropic 协议
```

**方式 B：写入项目 .env.local**（本地开发）

```bash
# .env.local（已在 .gitignore 中）
MODEL_API_KEY=sk-mg-xxx
MODEL_BASE_URL=https://model.zhenguanyu.com/v1
```

### Step 3：安装依赖

根据协议选择：

```bash
# OpenAI 协议
npm install openai

# Anthropic 协议
npm install @anthropic-ai/sdk

# Vercel AI SDK（推荐：统一接口 + 流式 + React hooks）
npm install ai @ai-sdk/openai
# 或
npm install ai @ai-sdk/anthropic
```

### Step 4：生成代码

根据用户的框架和需求生成对应代码。以下是常用模板：

- 文本聊天、Anthropic Messages、Vercel AI SDK、Function Calling → 使用下方模板。
- 图片、音频、embedding、Responses API、Gemini 原生协议、异步任务 → 先读 `references/relay-multimodal.md`，再按用户项目生成服务端代码。

---

## 代码模板

### Template A：Next.js + OpenAI SDK（非流式）

```typescript
// app/api/chat/route.ts
import OpenAI from 'openai';
import { NextResponse } from 'next/server';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL, // https://model.zhenguanyu.com/v1
});

export async function POST(req: Request) {
  const { messages } = await req.json();

  const completion = await client.chat.completions.create({
    model: 'gpt-5.5', // 须在密钥白名单内
    messages,
    temperature: 0.7,
  });

  return NextResponse.json({
    content: completion.choices[0].message.content,
  });
}
```

### Template B：Next.js + OpenAI SDK（流式 SSE）

```typescript
// app/api/chat/route.ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

export async function POST(req: Request) {
  const { messages } = await req.json();

  const stream = await client.chat.completions.create({
    model: 'gpt-5.5',
    messages,
    stream: true,
  });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      for await (const chunk of stream) {
        const text = chunk.choices[0]?.delta?.content || '';
        if (text) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`));
        }
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}
```

### Template C：Next.js + Vercel AI SDK（推荐：最简流式）

> 本模板以 `ai@^6` / `@ai-sdk/openai@^3` / `@ai-sdk/react@^3` 为目标版本。`ai@5` 及更早 API 不同（详见下方注释）。

```typescript
// app/api/chat/route.ts
import { createOpenAI } from '@ai-sdk/openai';
import { streamText, convertToModelMessages } from 'ai';

const model = createOpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

export async function POST(req: Request) {
  // ai@6 的 useChat 在 body 里发 UIMessage[]，需要先转换为 ModelMessage[]
  // ⚠️ convertToModelMessages 在 ai@6 是 async，必须 await，否则 streamText 会拿到 Promise 报 messages.some is not a function
  const { messages } = await req.json();

  const result = streamText({
    model: model('gpt-5.5'),
    messages: await convertToModelMessages(messages),
  });

  // ai@6：useChat 配套用 toUIMessageStreamResponse()
  // （ai@5 的 toDataStreamResponse() 已被移除，运行时会报 not a function）
  return result.toUIMessageStreamResponse();
}
```

前端配套（React，`@ai-sdk/react@^3`）：

```typescript
// app/page.tsx (or any client component)
'use client';
import { useState } from 'react';
import { useChat } from '@ai-sdk/react';

export default function Chat() {
  // ai@6 的 useChat 不再返回 input / handleInputChange / handleSubmit
  // 现在 input 由调用方自己受控，提交时手动调 sendMessage()
  const { messages, sendMessage, status } = useChat();
  const [input, setInput] = useState('');

  return (
    <div>
      {messages.map((m) => (
        <div key={m.id}>
          <strong>{m.role}:</strong>{' '}
          {m.parts
            .filter((p) => p.type === 'text')
            .map((p, i) => <span key={i}>{p.text}</span>)}
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim() || status === 'streaming') return;
          sendMessage({ text: input });
          setInput('');
        }}
      >
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask something..." />
        <button type="submit" disabled={status === 'streaming'}>Send</button>
      </form>
    </div>
  );
}
```

### Template D：Anthropic SDK（Claude 模型）

> **System prompt 形态注意**：Anthropic SDK 的 system **不是** messages 数组的元素，而是顶层 `system` 参数。
> 切勿写 `messages: [{role:'system', content:'...'}, ...]` —— 平台会直接返回 `400 invalid_request_error`：
> `messages: Unexpected role "system". The Messages API accepts a top-level system parameter, not "system" as an input message role.`

```typescript
// app/api/chat/route.ts
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL, // https://model.zhenguanyu.com（不加 /v1）
});

export async function POST(req: Request) {
  const { messages } = await req.json();

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 4096,
    system: 'You are a helpful assistant.', // ✅ 顶层参数；不要塞进 messages
    messages, // 只能含 role: 'user' | 'assistant'
  });

  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');

  return Response.json({ content: text });
}
```

### Template E：Anthropic + 流式

```typescript
// app/api/chat/route.ts
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

export async function POST(req: Request) {
  const { messages } = await req.json();

  const stream = client.messages.stream({
    model: 'claude-sonnet-4-6',
    max_tokens: 4096,
    system: 'You are a helpful assistant.', // ✅ 顶层参数（同 Template D 注意事项）
    messages,
  });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ text: event.delta.text })}\n\n`)
          );
        }
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });

  return new Response(readable, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}
```

### Template F：Function Calling / Tool Use（OpenAI）

> Tool Use 是「**两轮对话**」：第一轮模型决定要调函数 → 你执行函数 → 把结果作为新 message 喂回模型 → 第二轮模型用结果说人话。
> ⚠️ Tool 结果回填的 message **必须**是 `{ role: 'tool', tool_call_id, content }`——`tool_call_id` 不能省、`role` 不是 `'function'`（OpenAI 旧 API 写法）。

```typescript
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

const tools = [
  {
    type: 'function' as const,
    function: {
      name: 'get_weather',
      description: 'Get current weather for a city',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'City name' } },
        required: ['city'],
      },
    },
  },
];

// 你写好的真实业务函数
async function get_weather(args: { city: string }) {
  // 这里替换为真实调用（API / DB / ...）
  return { city: args.city, temp_c: 25, condition: 'sunny' };
}

export async function POST(req: Request) {
  const { messages } = await req.json();
  const conversation = [...messages]; // 我们要在这条数组上累加 tool 结果再发第二轮

  // 第一轮：让模型决定是否调工具
  const first = await client.chat.completions.create({
    model: 'gpt-5.5',
    messages: conversation,
    tools,
  });
  const assistantMessage = first.choices[0].message;
  conversation.push(assistantMessage); // 把模型的"我要调工具"这条原样塞回会话

  // 模型没调工具：直接结束
  if (!assistantMessage.tool_calls?.length) {
    return Response.json({ content: assistantMessage.content });
  }

  // 模型调了工具：依次执行 + 回填
  for (const call of assistantMessage.tool_calls) {
    const args = JSON.parse(call.function.arguments);
    let result: unknown;
    if (call.function.name === 'get_weather') {
      result = await get_weather(args);
    } else {
      result = { error: `Unknown tool: ${call.function.name}` };
    }
    conversation.push({
      role: 'tool',
      tool_call_id: call.id, // ✅ 必填，模型靠这个把工具结果跟它当初的 tool_call 配上
      content: JSON.stringify(result),
    });
  }

  // 第二轮：模型基于工具结果说人话
  const second = await client.chat.completions.create({
    model: 'gpt-5.5',
    messages: conversation,
    tools, // 仍要带上 tools 定义，模型可能继续调；不带会丢失上下文
  });

  return Response.json({ content: second.choices[0].message.content });
}
```

> **多轮工具调用**：模型在第二轮可能继续调工具（连续调用）。生产代码应该把上面这段包成 `while (response.choices[0].message.tool_calls?.length) { ... }` 循环，直到模型给出 `content` 非空且无 `tool_calls` 的回复。本模板只演示一轮。

---

## 注意事项

1. **密钥白名单**：API key 只能调用申请时勾选的模型，调白名单外的模型会 403
2. **模型 ID 精确匹配**：必须从 https://model.zhenguanyu.com/console/models 或 `GET /v1/models` 复制，不要猜测
3. **不要在客户端暴露 key**：所有调用必须走服务端（API Route / Server Action）
4. **Base URL 区别**：
   - OpenAI 协议：`https://model.zhenguanyu.com/v1`（带 /v1）
   - Anthropic 协议：`https://model.zhenguanyu.com`（不带 /v1，SDK 自动拼）
5. **协议不损能力，只换字段位**：实测同一模型在两边协议下 tool_use / reasoning / prompt cache 都拿得到，只是字段名/形态不同（详见上文「协议是兼容层」表）。如果代码已经按某一边协议写好，没必要为了"原生能力"切协议。
6. **Claude Desktop 限制**：`inferenceModels` 中的模型 ID 必须以 `claude-` 或 `anthropic-` 开头
7. **环境变量命名**：建议用 `MODEL_API_KEY` / `MODEL_BASE_URL` 而非 `OPENAI_API_KEY`，避免和其他工具冲突

## 排错

| 现象 | 原因 | 解决 |
|------|------|------|
| 400 `Unexpected role "system"` | Anthropic 协议下把 system 当成 message 元素了 | system 走顶层参数 `client.messages.create({ system: '...', messages: [...] })`，messages 只能含 `user` / `assistant` |
| 401 Unauthorized | 密钥无效或过期 | 去平台重新查看/申请密钥 |
| 403 模型不可用 | 模型不在密钥白名单 | 去平台申请追加模型权限 |
| 403 额度已用尽 | 用户/密钥的总额度或周期上限已达限额 | 去平台「我的密钥」查看用量，走审批流程申请提升额度（密钥级 `quota_usd` 或周期 `period_quota_usd`） |
| 404 路径含 `/v1/v1/messages` | Anthropic SDK baseURL 误带 `/v1` | `baseURL` 改为 `https://model.zhenguanyu.com`（裸域名，SDK 自动拼 `/v1/messages`） |
| 404 路径是 `/chat/completions` | OpenAI SDK baseURL 漏掉 `/v1` | `baseURL` 改为 `https://model.zhenguanyu.com/v1` |
| ECONNREFUSED | 网络不通 | 确认 pod 能访问 `model.zhenguanyu.com`（公司内网） |
| 流式中断 | 超时或并发限制 | 检查模型的 QPS 配额 |

## 参考

- Model 平台控制台：https://model.zhenguanyu.com
- 配置指南（Confluence）：https://confluence.zhenguanyu.com/pages/viewpage.action?pageId=1081713967
- Vercel AI SDK 文档：https://sdk.vercel.ai/docs
- Rush 项目环境变量：设置面板 → 环境变量
