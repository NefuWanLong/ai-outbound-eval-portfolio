# Relay Multimodal Reference

本文件只覆盖 ModelGate `relay` 下适合 Rush 项目直接调用的模型能力。所有调用都必须在服务端执行，不要在客户端组件中暴露 `MODEL_API_KEY`。

## 通用约定

| 项目 | 值 |
|---|---|
| OpenAI 兼容 Base URL | `https://model.zhenguanyu.com/v1` |
| Anthropic 兼容 Base URL | `https://model.zhenguanyu.com` |
| 鉴权 | `Authorization: Bearer ${MODEL_API_KEY}`，Anthropic SDK 可用 `apiKey` |
| 模型 ID | 从 `GET /v1/models` 或控制台复制，不能猜 |

除 Anthropic Messages 外，本文件里的 `/models`、`/responses`、`/embeddings`、`/images/*`、`/audio/*`、`/tasks/*` 都默认使用 OpenAI 兼容 Base URL，也就是 `MODEL_BASE_URL=https://model.zhenguanyu.com/v1`。Gemini 原生透传使用 `https://model.zhenguanyu.com/gemini/...`。

OpenAPI 对部分 OpenAI 兼容请求体只声明为 `type: object`。生成代码时可以使用 OpenAI 兼容协议常见字段，但不要声称文档完整列出了所有字段。

## 模型列表和模型校验

优先用模型列表接口确认 key 能调用哪些模型。

```typescript
// app/api/models/route.ts
export async function GET() {
  const res = await fetch(`${process.env.MODEL_BASE_URL}/models`, {
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
    },
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

如果使用 OpenAI SDK：

```typescript
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL, // https://model.zhenguanyu.com/v1
});

const models = await client.models.list();
```

## Responses API

用于用户明确要求 Responses API、o-series、codex 或 reasoning 形态的场景。不要把 `POST /v1/responses/compact` 推荐给普通 Rush 应用；它是 Codex / 会话压缩特殊用途。

```typescript
// app/api/respond/route.ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

export async function POST(req: Request) {
  const { input, model = 'gpt-5.5' } = await req.json();

  const response = await client.responses.create({
    model,
    input,
  });

  return Response.json(response);
}
```

如果当前 OpenAI SDK 版本不支持 `responses`，用 fetch：

```typescript
export async function POST(req: Request) {
  const body = await req.json();

  const res = await fetch(`${process.env.MODEL_BASE_URL}/responses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  return new Response(res.body, {
    status: res.status,
    headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/json' },
  });
}
```

## Embeddings

用于 RAG、语义搜索、相似度匹配。模型 ID 必须来自 `/v1/models` 或控制台。

```typescript
// app/api/embed/route.ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

export async function POST(req: Request) {
  const { input, model = 'text-embedding-3-large' } = await req.json();

  const embedding = await client.embeddings.create({
    model,
    input,
  });

  return Response.json({
    embeddings: embedding.data.map((item) => item.embedding),
    usage: embedding.usage,
  });
}
```

## 图片生成

同步图片生成使用 `POST /v1/images/generations`。请求体是 JSON，常见字段包括 `model`、`prompt`、`n`、`size`。

```typescript
// app/api/images/generate/route.ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.MODEL_API_KEY,
  baseURL: process.env.MODEL_BASE_URL,
});

export async function POST(req: Request) {
  const { prompt, model = 'gpt-image-2', size = '1024x1024', n = 1 } = await req.json();

  const image = await client.images.generate({
    model,
    prompt,
    size,
    n,
  });

  return Response.json(image);
}
```

如果 SDK 的图片参数类型与网关模型不匹配，用 fetch 透传：

```typescript
export async function POST(req: Request) {
  const body = await req.json();

  const res = await fetch(`${process.env.MODEL_BASE_URL}/images/generations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

## 图片编辑

⚠️ **`/v1/images/edits` 不是所有模型都认**——它是 OpenAI 式协议，只有 OpenAI 系模型（如 `gpt-image-2`）支持。生成代码前必须先按下表判断模型走哪条协议，不要无条件套 `/v1/images/edits`。

### 图片编辑协议按模型分流（实测结论，2026-07-02 建立 / 2026-07-03 修正 Gemini）

**三条协议，按模型家族分流**（不是两条——Gemini 必须单独拎出来，见下方 ⚠️）：

| 模型/家族 | 编辑走哪个接口 | 实测报错 / 陷阱（用错接口时） |
|---|---|---|
| OpenAI 系（如 `gpt-image-2`） | `POST /v1/images/edits`，multipart `FormData`，待编辑图作 `image[]` | 若改走 `/v1/images/generations` 带 `image` 字段：`Unknown parameter: 'image'` |
| Doubao / Seedream 系（如 `doubao-seedream-5-0-*`） | `POST /v1/images/generations`，**JSON body**，待编辑图作 `image` 字段（data URL：`data:<mime>;base64,<...>`），效果等同 image-to-image | 若改走 `/v1/images/edits`：`missing 'messages' parameter` |
| **Gemini 系（如 `gemini-*-image`）** | **原生 `POST /gemini/v1beta/models/{model}:generateContent`**，待编辑图作 `inline_data` 内联进 `contents[].parts`，`generationConfig.responseModalities:['IMAGE']` | ⚠️ **两条 OpenAI 兼容路都不行**：`/v1/images/edits` 报 `PARAM_INVALID`；`/v1/images/generations`+`image` 会**静默无视输入图、只按文字重画**（接口返回 200 且有图，但主体被换掉、严重偏离原图，无报错！） |

> ⚠️ **Gemini 图生图必须走原生 `generateContent`（`inline_data`），绝不能走 `/v1/images/generations`+`image`**。后者是最隐蔽的坑：接口 200、`data[]` 里有图，看起来"成功"，但 Gemini 把输入图**完全忽略**、纯按 prompt 重画（真实照片实测：橘猫 → 暹罗猫/虎斑猫）。这正是"Gemini 编辑严重偏离用户意图"的根因——**是调用方式错，不是 Gemini 能力弱**（gpt/doubao 同样操作忠实）。换原生 `generateContent`（图作 `inline_data`）后忠实保留内容。

**判断规则**：拿不准某个具体模型属于哪一类时，**先按上表试对应协议**；如果报错信息里出现 `Unknown parameter: 'image'` / `PARAM_INVALID` / `missing 'messages' parameter` 这类，说明协议选反了，换另一条重试，不要当成模型不支持编辑就放弃。**三条协议对图片编辑能力本身没有优劣之分，纯粹是各模型接口兼容性决定的分流**，不要误判为"只有 OpenAI 模型能编辑图片"。**尤其注意**：Gemini 走错接口**不报错**，只是内容漂移——所以别靠"接口 200 就算成功"来判断，Gemini 编辑一律直接用原生 `generateContent`。

### OpenAI 系：`/v1/images/edits`（multipart）

使用 `POST /v1/images/edits`，必须用 multipart `FormData`。OpenAPI 明确列出的字段包括：

| 字段 | 必填 | 说明 |
|---|---:|---|
| `image[]` | 是 | 一个或多个待编辑图像文件 |
| `prompt` | 是 | 编辑指令 |
| `model` | 是 | 模型名称，如 `gpt-image-2` |
| `mask` | 否 | 遮罩图 |
| `size` | 否 | 如 `1024x1024` |
| `quality` | 否 | `low` / `medium` / `high` / `auto` |
| `n` | 否 | 生成张数 |
| `output_format` | 否 | `png` / `jpeg` / `webp` |

```typescript
// app/api/images/edit/route.ts
export async function POST(req: Request) {
  const incoming = await req.formData();
  const form = new FormData();

  for (const image of incoming.getAll('image')) {
    if (image instanceof File) {
      form.append('image[]', image, image.name);
    }
  }

  const passthroughFields = ['prompt', 'model', 'mask', 'size', 'quality', 'n', 'output_format'];
  for (const field of passthroughFields) {
    const value = incoming.get(field);
    if (value instanceof File) {
      form.append(field, value, value.name);
    } else if (typeof value === 'string' && value) {
      form.append(field, value);
    }
  }

  const res = await fetch(`${process.env.MODEL_BASE_URL}/images/edits`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
    },
    body: form,
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

### Doubao / Seedream 系：`/v1/images/generations` + `image` 字段（i2i）

Doubao 系**不接受** `/v1/images/edits`（报 `missing 'messages' parameter`）。编辑请求改用 `POST /v1/images/generations`，请求体是 JSON，比纯文生图多一个 `image` 字段（待编辑图的 data URL）：

```typescript
// app/api/images/edit/route.ts（Doubao 分支）
export async function POST(req: Request) {
  const { prompt, model, imageBase64, imageMimeType, size } = await req.json();

  const res = await fetch(`${process.env.MODEL_BASE_URL}/images/generations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model, // 如 'doubao-seedream-5-0-260128'
      prompt, // 编辑指令
      image: `data:${imageMimeType};base64,${imageBase64}`, // 待编辑图，data URL
      n: 1,
      ...(size ? { size } : {}),
    }),
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

响应形状和纯文生图一致（`data[].url` 或 `data[].b64_json`），不需要额外解析逻辑。

> ⚠️ **只有 Doubao 走这条**。Gemini 看似同为"生成式多模态"，但走 `/v1/images/generations`+`image` 会静默无视输入图（见上方分流表），必须走下方原生 `generateContent`。

### Gemini 系：原生 `generateContent` + `inline_data`（唯一正确的 Gemini 图生图方式）

Gemini 图片模型（`gemini-*-image`）的图生图/编辑**必须走 Gemini 原生透传接口** `POST /gemini/v1beta/models/{model}:generateContent`，把待编辑图作为 `inline_data`（base64）内联进 `contents[].parts`，并用 `generationConfig.responseModalities:['IMAGE']` 要求图片输出。

> **为什么不能用 `/v1/images/generations`+`image`**：那条对 Gemini 会**静默无视输入图、只按文字重画**——接口返回 200 且有图，但主体被换掉，无任何报错。这是"Gemini 编辑偏离原图"的根因（真实照片实测：橘猫→暹罗猫）。换原生 `generateContent`（`inline_data`）后忠实保留内容。

```typescript
// app/api/images/edit/route.ts（Gemini 分支）
export async function POST(req: Request) {
  const { prompt, model, imageBase64, imageMimeType } = await req.json();
  // 如 model = 'gemini-3-pro-image' / 'gemini-3.1-flash-image'

  const callGemini = () =>
    fetch(
      `https://model.zhenguanyu.com/gemini/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt }, // 编辑指令
                {
                  inline_data: {
                    // 待编辑图，直接内联 base64（不是 data URL，不带 data: 前缀）
                    mime_type: imageMimeType, // 如 'image/png'
                    data: imageBase64,
                  },
                },
              ],
            },
          ],
          // 要求图片输出；编辑场景不要传 imageConfig.aspectRatio（保留输入图比例）
          generationConfig: { responseModalities: ['IMAGE'] },
        }),
      }
    );

  // Gemini 偶发返回 200 但只有文本（无图），对这种情况重试一次
  let res = await callGemini();
  let json = await res.json();
  let image = extractGeminiInlineImage(json);
  if (res.ok && !image) {
    res = await callGemini();
    json = await res.json();
    image = extractGeminiInlineImage(json);
  }

  if (!res.ok || !image) {
    return Response.json(
      { error: 'Gemini 未返回图片', raw: json },
      { status: res.ok ? 502 : res.status }
    );
  }

  // 统一成 { b64_json } 形状回给前端（与 OpenAI 图片接口对齐）
  return Response.json({
    data: [{ b64_json: image.data, mime_type: image.mimeType }],
  });
}

// 从 Gemini 响应里取出内联图片；字段可能是 snake_case 或 camelCase，都兼容
function extractGeminiInlineImage(json: any) {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    const inline = part.inline_data ?? part.inlineData;
    if (inline?.data) {
      return {
        data: inline.data, // base64
        mimeType: inline.mime_type ?? inline.mimeType ?? 'image/png',
      };
    }
  }
  return null;
}
```

**Gemini 响应形状**（和 OpenAI 图片接口**不一样**，需专门解析）：图片在 `candidates[0].content.parts[].inline_data.data`（base64）。上面 `extractGeminiInlineImage` 已处理 snake_case / camelCase 两种字段名。

**Gemini 文生图（无输入图）** 也走同一接口，只是 `parts` 里去掉 `inline_data`、只留 `{ text }`；要控制输出比例时在 `generationConfig.imageConfig.aspectRatio` 传 `"1:1"` / `"16:9"` 等（Gemini 在 `/v1/images/generations` 上无视 `size`，只有原生 `aspectRatio` 生效）。

## STT 语音转文字

`POST /v1/audio/transcriptions` 使用 multipart `FormData`，文档明确 `file` 和 `model` 必填。

```typescript
// app/api/audio/transcribe/route.ts
export async function POST(req: Request) {
  const incoming = await req.formData();
  const file = incoming.get('file');
  const model = incoming.get('model') || 'whisper-1';

  if (!(file instanceof File)) {
    return Response.json({ error: 'audio file is required' }, { status: 400 });
  }

  const form = new FormData();
  form.append('file', file, file.name);
  form.append('model', String(model));

  const res = await fetch(`${process.env.MODEL_BASE_URL}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
    },
    body: form,
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

## TTS 文字转语音

`POST /v1/audio/speech` 返回音频二进制流，不要当 JSON 解析。常见请求字段是 `model`、`input`、`voice`。

```typescript
// app/api/audio/speech/route.ts
export async function POST(req: Request) {
  const body = await req.json();

  const res = await fetch(`${process.env.MODEL_BASE_URL}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const audio = await res.arrayBuffer();

  return new Response(audio, {
    status: res.status,
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg',
      'Cache-Control': 'no-store',
    },
  });
}
```

前端播放时调用自己的 API route，再转 blob URL：

```typescript
const res = await fetch('/api/audio/speech', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'tts-1', input: '你好', voice: 'alloy' }),
});

const blob = await res.blob();
const url = URL.createObjectURL(blob);
new Audio(url).play();
```

## Gemini 原生协议透传

只有当用户明确要 Gemini 原生 `generateContent` / `streamGenerateContent` 时使用。`path` 是 Gemini API 路径，例如 `v1beta/models/gemini-2.5-flash:generateContent`。

```typescript
// app/api/gemini/route.ts
export async function POST(req: Request) {
  const { path, body } = await req.json();

  const res = await fetch(`https://model.zhenguanyu.com/gemini/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  return new Response(res.body, {
    status: res.status,
    headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/json' },
  });
}
```

不要把任意用户输入的 `path` 直接用于生产代理；真实应用应限制允许的 Gemini 路径，避免变成开放代理。

## 异步 image / video 任务

异步任务是高级场景。提交任务用 `POST /v1/tasks/{kind}`，查询任务用 `GET /v1/tasks/{id}`。OpenAPI 中 `relay.TaskRequestBody` 字段包括 `kind`、`model`、`payload`、`size`、`n_images`、`duration_sec`。

```typescript
// app/api/tasks/[kind]/route.ts
export async function POST(req: Request, { params }: { params: { kind: string } }) {
  const body = await req.json();

  const res = await fetch(`${process.env.MODEL_BASE_URL}/tasks/${params.kind}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

```typescript
// app/api/tasks/status/[id]/route.ts
export async function GET(_: Request, { params }: { params: { id: string } }) {
  const res = await fetch(`${process.env.MODEL_BASE_URL}/tasks/${params.id}`, {
    headers: {
      Authorization: `Bearer ${process.env.MODEL_API_KEY}`,
    },
  });

  const data = await res.json();
  return Response.json(data, { status: res.status });
}
```

## 生成代码时的安全检查

- 所有 ModelGate 调用必须在 API Route / Server Action / 后端服务中执行。
- 客户端只能调用自己的后端 endpoint，不能带 `MODEL_API_KEY`。
- multipart 接口不要手写 `Content-Type`，让 `fetch` 自动设置 boundary。
- TTS 响应不要 `res.json()`，必须按二进制处理。
- 如果用户给了模型名，仍建议提供 `/v1/models` 校验步骤，避免白名单或拼写问题。
