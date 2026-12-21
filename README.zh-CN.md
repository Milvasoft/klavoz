<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/klavoz-logo-dark.svg">
    <img src="docs/assets/klavoz-logo.svg" alt="Klavoz" height="72">
  </picture>
</h1>

[English](README.md) · [Türkçe](README.tr.md) · **简体中文**

[![CI](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml/badge.svg)](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml)

**只要问“怎么做”，Klavoz 就在你自己的屏幕上一步一步演示给你看。**

Klavoz 用语言模型实时编写应用内的产品导览。当用户问“这个怎么做？”时，它读取用户当前所在的屏幕，指出接下来要做的那一件事，
等用户完成后再次读取屏幕。没有人需要编写或维护导览，步骤中还会用到用户自己的数据（“选择你的 order-api 连接”）。

适用于 Web 应用（React、Vue、Angular、Svelte 或不用框架）和 React Native 应用（测试版，Android）。

**[klavoz.milvasoft.com/zh](https://klavoz.milvasoft.com/zh)**：直接问这个页面，它会带你看一圈。

## 看看效果

每段都是使用真实模型（Claude Haiku 5.5）一镜到底录制的。前两段录自[演示应用](apps/demo)。

**在应用的聊天窗口中：** 两个问题，两次导览。（[视频](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-chat.mp4)）

[![用户询问如何添加联系人以及在哪里导出数据，Klavoz 在屏幕上演示每一步](docs/assets/demo-chat.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-chat.mp4)

**使用 [Chrome 扩展](apps/extension)：** 连接服务器，无需改动代码即可在网站上试用导览，录制一个目标并回放。（[视频](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-extension.mp4)）

[![Klavoz 侧边栏启动导览，录制三个步骤并回放](docs/assets/demo-extension.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-extension.mp4)

**在手机上：** 在 React Native 应用 [Dump](https://dumpapp.io) 中，以应用自身的配色进行导览。使用
[`@klavoz/react-native`](packages/react-native)（测试版，Android）的原型录制。（[视频](https://github.com/Milvasoft/klavoz/releases/download/v0.2.0/demo-mobile.mp4)）

[![用户在手机上询问如何切换到深色模式，Klavoz 带他依次进入个人资料、设置和外观](docs/assets/demo-mobile.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.2.0/demo-mobile.mp4)

## 为什么用 Klavoz

- **实时生成，而非脚本：** 根据真实屏幕，一次只给一步。用户走偏了，导览会跟上。
- **安全的设计：** 输入框的内容绝不会离开浏览器或手机（只发送“已填写”或“为空”）；标签中的邮箱、长串数字、ID 和令牌会被遮盖
  （按钮或标题中显示的人名不会遮盖，请用 `ignore` 排除这些区域）；模型只能指向屏幕上存在的元素。你自己的遮盖规则会在此之上运行，`preview()` 可以显示将要发送的内容。
- **演示，或者替用户完成：** 在“替我完成”模式下，Klavoz 会以便于跟随的速度自己点击各个步骤。值仍由用户填写，删除、付款、发送或发布的步骤也仍由用户自己完成。
- **知道何时该交给人工：** 导览中断时会提供“联系支持”，并附上目标和步骤，发送到你的帮助台或 webhook。开启 `assist` 后，当用户反复点击同一处或反复看到同一个错误时，它会主动提供帮助。
- **告诉你界面哪里让人困惑：** 列出导览未能完成的问题，以及用户停下的页面。另外还有一张“新功能”卡片，每一项都能启动一次导览。
- **能找到屏幕上没有的东西：** 代码旁边的一张小地图会告诉它其他页面、标签页和菜单里有什么（Web）。
- **适合 AI 编写的代码：** 一个[智能体技能](skills/klavoz)会在你的编程智能体工作时为新界面打标签，并让地图保持最新；[`klavoz-scan`](packages/scan) 可以为已有应用生成第一张地图。
- **适配任何聊天：** 带模型设置的现成聊天组件（Web）、供你自己的 LLM 使用的 `show_me` 工具，或者在你的聊天旁边放一个“演示给我看”按钮。
- **支持任何模型：** Anthropic、OpenAI、Gemini、Azure OpenAI、Amazon Bedrock、Mistral、Groq、DeepSeek、xAI、OpenRouter 以及
  [更多提供商](packages/server#models-and-providers)，只需一个密钥；也支持其他任何兼容 OpenAI 的服务器、本地模型（Ollama、LM Studio、vLLM），
  以及用于开发的模拟模型。
- **与你的应用风格一致：** 导览采用你的颜色、圆角和字体，也可以传入 CSS 变量，从而跟随你的深色模式。
  [主题](docs/integration.md#make-it-look-like-your-app)。
- **用得越多越便宜：** 曾带用户达成目标的步骤，会直接展示给下一位用户，不再调用模型，并按应用版本分别保存。
  [成本](packages/server/README.md#cost)。
- **是向导，不是聊天机器人：** 内置聊天只回答与你的应用有关的问题，其他一概谢绝。
- **自行托管：** 一个 Node 服务器（`npx @klavoz/server` 或 Docker）。托管版本 [Klavoz Cloud](apps/cloud) 即将推出。
- **用真实导览测试：** 每次改动都会让模拟用户在演示应用上完成 [15 个目标](apps/eval)；Claude Haiku 5.5 全部达成。
- **快速小巧：** 使用 Claude Haiku 5.5 时，每一步的模型耗时约 1 到 2 秒，以模拟用户测得。

## 软件包

| 软件包 | 说明 |
|---|---|
| [`klavoz`](packages/core) | 浏览器引擎：读取屏幕、导览循环、高亮与气泡、无界面的聊天客户端、`<script>` 构建版本。 |
| [`@klavoz/react`](packages/react) | `KlavozProvider`、`useKlavoz`、`<KlavozChat>`、`<ShowMeButton>`。 |
| [`@klavoz/vue`](packages/vue)、[`@klavoz/angular`](packages/angular)、[`@klavoz/svelte`](packages/svelte) | 面向 Vue 3、Angular 21+ 和 Svelte 5 的同等功能：初始化、聊天和“演示给我看”按钮。 |
| [`@klavoz/react-native`](packages/react-native) | 测试版，Android：面向 React Native 应用的导览引擎、高亮、气泡和提问按钮。 |
| [`@klavoz/server`](packages/server) | 导览与聊天接口、模型提供商、统计、CLI 和 Docker。 |
| [`@klavoz/protocol`](packages/protocol) | 共享协议：类型、步骤提示词与解析器、`show_me` 工具定义。 |
| [`@klavoz/scan`](packages/scan) | `klavoz-scan`：在无头 Chrome 中打开你的应用，不点击任何有风险的东西，生成第一份 `klavoz.map.json`。 |
| [Python](adapters/python)、[.NET](adapters/dotnet) | 面向 Python（ASGI、FastAPI）或 ASP.NET Core 后端的服务器，路由和提示词相同。 |
| [Chrome 扩展](apps/extension) | 面向应用所有者：无需写代码即可在自己的应用上试用 Klavoz，录制标签和目标，观察导览。 |
| [智能体技能](skills/klavoz) | 面向编程智能体：编写 Klavoz 能够引导的界面。 |
| [Klavoz Cloud](apps/cloud) | 面向多个应用的托管服务器：项目、密钥、配额、用量、自带模型密钥、控制台。尚未上线。 |
| [评估](apps/eval) | 在演示应用上用模拟用户运行真实导览，按目标打分；在 CI 中运行。 |
| [演示](apps/demo) | 一个用到以上全部内容的小型 CRM，无需 API 密钥即可运行。 |

## 快速开始

```bash
# 1. 服务器（模拟模型；使用真实模型：ANTHROPIC_API_KEY=...，或其他提供商的密钥加 KLAVOZ_MODELS）
KLAVOZ_MOCK=1 npx @klavoz/server --port 8787
```

```tsx
// 2. 你的 React 应用
import { KlavozProvider, KlavozChat } from '@klavoz/react'

export function App() {
  return (
    <KlavozProvider server="http://localhost:8787">
      <YourApp />
      <KlavozChat variant="floating" title="帮助" suggestions={['怎么添加联系人？']} />
    </KlavozProvider>
  )
}
```

Vue、Angular 或 Svelte：使用 [`@klavoz/vue`](packages/vue)、[`@klavoz/angular`](packages/angular) 或 [`@klavoz/svelte`](packages/svelte)。不用框架？一个标签即可：

```html
<script src="https://unpkg.com/klavoz/dist/klavoz.iife.js" data-server="http://localhost:8787" data-launcher></script>
```

使用 React Native（测试版，Android）？运行 `npm install @klavoz/react-native@beta`，然后包裹你的应用。提问“怎么做？”的按钮已包含在内：

```tsx
import { KlavozProvider } from '@klavoz/react-native'

<KlavozProvider server="https://klavoz.example.com" route={usePathname()} appVersion={version}>
  <YourApp />
</KlavozProvider>
```

模态框、选项以及测试环境，请参阅[它的 README](packages/react-native/README.md)（英文）。

在 Web 上，可以为重要控件加几个标签来帮助模型（可选，但会可靠得多）：

```html
<a href="/contacts" data-tour="nav-contacts">联系人</a>
<button data-tour="contact-new">新建联系人</button>
<div data-tour-state="unsaved" hidden>有未保存的更改</div>
```

关于使用现有聊天、向 Klavoz 介绍你的应用、requirements API 以及衡量导览效果，请参阅
[docs/integration.md](docs/integration.md)（英文）。

## 服务器

Klavoz 由两部分组成。应用中的 SDK 读取屏幕并绘制导览。服务器是位于应用和模型之间的小型 HTTP API：应用把问题和屏幕上的控件发给它，
它返回接下来的一步。

```
你的应用  ──  问题 + 屏幕上的控件  ──▶  Klavoz 服务器  ──▶  模型（Claude、GPT、Gemini、Ollama...）
          ◀──     “点击设置”       ──
```

它的作用是：不让模型密钥出现在应用里，了解你的应用是什么，限制请求量，无需模型即可重复已知步骤，并统计导览次数和成本。它不需要数据库：
学到的内容保存在内存中，也可以选择保存到文件，或在多台服务器时保存到 Redis（[存储](packages/server/README.md#store)）。

在 `klavoz.config.json` 中描述你的应用：

```json
{
  "app": { "name": "Acme CRM", "description": "一个 CRM。侧边栏有联系人、商机和设置。" },
  "keys": { "public": ["a-public-key"], "admin": ["a-secret-for-the-stats"] },
  "allowedOrigins": ["https://app.example.com"]
}
```

用 Node 运行：

```bash
ANTHROPIC_API_KEY=... npx @klavoz/server --config klavoz.config.json --port 8787
```

或者克隆本仓库后用 Docker 运行：

```bash
docker build -f packages/server/Dockerfile -t klavoz-server .
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=... -v $PWD/klavoz.config.json:/app/klavoz.config.json klavoz-server
```

访问 `http://localhost:8787/health` 可以确认它是否已启动。然后把它的地址和公钥（public）交给 SDK。如果你已有 Node 后端，它也可以
[在其中运行](packages/server/README.md#in-your-own-server)（Express、Next.js、Hono）。其余内容都在[服务器的 README](packages/server/README.md) 中（英文）。

## 运行演示

```bash
pnpm install
pnpm build
pnpm demo   # http://localhost:5173，模拟服务器在 :8787
```

## 许可证

Apache-2.0。由 [Milvasoft](https://milvasoft.com) 打造。
