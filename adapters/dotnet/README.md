# Klavoz.Server (.NET)

The Klavoz HTTP API for ASP.NET Core backends, without Node: one `app.MapKlavoz(...)` call serves the same routes as
[`@klavoz/server`](../../packages/server), so the Klavoz browser SDK, the React and React Native packages and the Chrome
extension talk to it unchanged.

- `GET /health`
- `GET /v1/config` (public key)
- `POST /v1/tour/next`, `POST /v1/tour/finish` (public key)
- `GET /v1/tour/stats` (admin key)
- `POST /v1/chat` (public key; server-sent events)

It targets .NET 8 or newer, uses only ASP.NET Core itself (minimal APIs, `HttpClient`, `System.Text.Json`) and has no
other dependencies.

## Install

```sh
dotnet add package Klavoz.Server
```

## Minimal setup

```csharp
using Klavoz.Server;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

app.MapKlavoz("/klavoz", options =>
{
    options.Knowledge = AppKnowledge.Load("klavoz.config.json");   // or build an AppKnowledge in code
    options.Providers.Anthropic = new ProviderKey(builder.Configuration["Anthropic:ApiKey"]!);
    options.Keys.Public.Add("pk_live_...");
    options.Keys.Admin.Add("ak_live_...");
    options.AllowedOrigins = new() { "https://app.example.com" };
});

app.Run();
```

The browser SDK then uses `https://your.server/klavoz` as its server address. Without any provider the server uses the
mock model (`mock/mock`), which needs no key: good for trying the SDK and for tests.

`MapKlavoz` returns the route group, so the usual endpoint conventions apply to it, for example
`app.MapKlavoz(...).RequireRateLimiting("klavoz")` or `.RequireHost("api.example.com")`. Klavoz answers CORS preflights
itself; do not put ASP.NET's CORS middleware in front of the same routes with different rules.

## Options

| Option | What |
|---|---|
| `Knowledge` | What the app is: `AppKnowledge` with `App` (name, description), `Goals` (id, match, hint, doneWhen) and `Places`. `AppKnowledge.Load(path)` reads the Node server's `klavoz.config.json` (its `places` may be the path of `klavoz.map.json`); `AppKnowledge.FromJson(node)` takes the same JSON. |
| `Providers` | `Anthropic` and `OpenAI` (`new ProviderKey(apiKey, baseUrl)`), `Named` (`["gemini"] = new ProviderKey(...)`, for the providers the Node server knows by name: gemini, azure, bedrock, mistral, groq, deepseek, xai, cohere, moonshot, qwen, zai, cerebras, together, fireworks, nvidia, huggingface, openrouter, vercel; azure and bedrock need `BaseUrl`), `Compatible` (`new CompatibleProvider("ollama", "http://localhost:11434/v1")` for any OpenAI-compatible server), `Mock` and `Custom` (a model-id prefix to your own `IKlavozProvider`). |
| `Models` | Offered models: `new ModelOption { Id = "provider/model", Label = "...", Price = new ModelPrice(1, 5), Temperature = false }`, price in USD per million tokens. Without it, Anthropic offers Claude Haiku, Sonnet and Opus 5.5; other providers need their models listed. |
| `DefaultModel`, `TourModel` | The chat's default; the tour steps' default (a fast, cheap one: the first haiku when not set). |
| `Keys` | `Public` and `Admin` lists. No keys: everything is open (development). The key comes in `Authorization: Bearer <key>` or `?key=`. |
| `AllowedOrigins` | `null` (default) allows every origin; otherwise a list. Add `"chrome-extension://*"` while you use the Klavoz Chrome extension. |
| `Limits` | `new KlavozLimits { PerMinute = 300, PerDay = 5000, PerKeyPerDay = 10000 }` (the defaults): model requests per client a minute and a day, and per public key a day; `0` turns one off, `null` turns them all off. Admin keys are not limited. |
| `TrustProxy` | Behind a reverse proxy: how many proxies to trust for `X-Forwarded-For`. With `0` (default) the connection's address is used, which is right when `UseForwardedHeaders()` already set it. |
| `UserData` | `Func<HttpContext, Task<IDictionary<string, IEnumerable<string>>?>>`: names from the signed-in user's own data, merged with the browser's, so a step can say "pick your order-api connection". `context.User` is there if authentication runs before the endpoint. |
| `Logger` | An `ILogger`; default the app's logger factory, category `Klavoz`. One line per step and chat answer at Information. |
| `HttpClient` | For the provider calls; default one shared client. Pass one from `IHttpClientFactory` to add proxies or resilience handlers. |

To read the config or the stats elsewhere, build the server yourself:

```csharp
var klavoz = new KlavozServer(options, app.Logger);
app.MapKlavoz("/klavoz", klavoz);
// klavoz.Config(), klavoz.Stats()
```

### Your own provider

```csharp
sealed class MyModel : IKlavozProvider
{
    public string Name => "mine";

    // A tour step: request.System, request.Prompt, request.Model...
    public async Task<Completion> CompleteAsync(CompleteRequest request, CancellationToken ct = default) =>
        new(await CallMyModel(request.System, request.Prompt, ct), null, null, request.Model);

    // The chat: request.System, request.Messages, request.Tools.
    public async IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest request, [EnumeratorCancellation] CancellationToken ct = default)
    {
        await foreach (var piece in StreamMyModel(request.System, request.Messages, ct)) yield return StreamChunk.Delta(piece);
        yield return StreamChunk.Usage(null, null);
    }
}

options.Providers.Custom["mine"] = new MyModel();
options.Models = new() { new ModelOption { Id = "mine/v1", Label = "Mine" } };
```

A chat model that calls the `show_me` tool yields `StreamChunk.Tool("show_me", new JsonObject { ["goal"] = "..." })`.

## The same prompt as the Node server

The fixed prompt text and the `show_me` tool are not copied by hand: `packages/protocol/scripts/export-prompts.ts`
writes them to `adapters/shared/prompts.json`, which this package embeds as a resource. The functions that put a prompt
together (`Protocol.TourInstructions`, `TourInput`, `ChatInstructions`, `ParseStep`) are ported with JavaScript's string
rules (UTF-16 lengths, its whitespace and word boundaries, its number formatting), and the tests check them byte for
byte against cases the TypeScript code wrote (`adapters/shared/golden`). The request checks, the server's answers
(status, headers, body, SSE events, and what each provider call was asked) and the mock model are checked the same way
against `@klavoz/server`.

After changing the prompt or the server:

```sh
pnpm --filter @klavoz/protocol export-prompts
pnpm --filter @klavoz/server export-golden
```

## What differs from the Node server

- **No replay.** The Node server can show steps that already led other users to a goal again without calling the model
  (`replay`); this port always asks the model. A request's `version` is accepted and ignored, and `replayed` in the
  stats stays 0.
- **No store.** Limits and stats live in memory, per process: several instances each count for themselves, and a
  restart starts afresh. There is no file or Redis store and no `statsFile`.
- **No CLI, environment variables or Docker image.** You set the options in code (or bind them from your own
  configuration); there is no `klavoz-server check`.
- **Outside the prefix** ASP.NET answers, not Klavoz: a path that is not under `/klavoz` gets your app's own 404.
- **`UserData`** gets the `HttpContext` instead of a fetch `Request`.
- **`HEAD`** answers with headers only (the Node handler returns the body too; servers drop it anyway).
- The chat stops the model call when the client disconnects (`HttpContext.RequestAborted`), as the Node server does;
  the step call has the same 60 s timeout.

## Tests

```sh
dotnet test
```

The tests use the mock model, a scripted provider and fake HTTP handlers: no network, no keys.

## License

Apache-2.0
