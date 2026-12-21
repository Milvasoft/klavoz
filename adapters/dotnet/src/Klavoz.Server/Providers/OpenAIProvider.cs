using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;

namespace Klavoz.Server.Providers;

/// <summary>OpenAI Chat Completions, and any server that speaks it (Ollama, vLLM, LM Studio, OpenRouter...).</summary>
public sealed class OpenAIProvider : IKlavozProvider
{
    private readonly AdaptivePost _post;
    private readonly string _maxField;
    private readonly bool _effort;

    /// <param name="name">The prefix of its model ids: openai, ollama...</param>
    /// <param name="apiKey">Sent as a bearer token, or in keyHeader.</param>
    /// <param name="baseUrl">Default https://api.openai.com/v1</param>
    /// <param name="maxTokensField">OpenAI wants max_completion_tokens; most compatible servers want max_tokens (the default off OpenAI).</param>
    /// <param name="effort">Send reasoning_effort; default only for OpenAI itself.</param>
    /// <param name="keyHeader">The header of the key, such as api-key for Azure.</param>
    /// <param name="client">Default: a shared HttpClient.</param>
    public OpenAIProvider(string name = "openai", string? apiKey = null, string? baseUrl = null, string? maxTokensField = null, bool? effort = null,
        string? keyHeader = null, HttpClient? client = null)
    {
        Name = name;
        var url = (baseUrl ?? "https://api.openai.com/v1").TrimEnd('/') + "/chat/completions";
        _maxField = maxTokensField ?? (name == "openai" ? "max_completion_tokens" : "max_tokens");
        _effort = effort ?? name == "openai";
        IEnumerable<KeyValuePair<string, string>> Headers()
        {
            if (string.IsNullOrEmpty(apiKey)) return Array.Empty<KeyValuePair<string, string>>();
            return new[] { keyHeader is not null ? new KeyValuePair<string, string>(keyHeader, apiKey) : new KeyValuePair<string, string>("authorization", $"Bearer {apiKey}") };
        }
        _post = new AdaptivePost(name, () => url, Headers, () => client ?? SharedHttp.Client);
    }

    public string Name { get; }

    /// <summary>How long a step call may take. Default 60 seconds.</summary>
    public TimeSpan StepTimeout { get; init; } = TimeSpan.FromSeconds(60);

    /// <summary>Message content is a string, or parts of which only the text ones are the answer.</summary>
    private static string TextOf(JsonNode? content)
    {
        if (Js.Str(content) is { } s) return s;
        if (content is not JsonArray parts) return "";
        return string.Concat(parts.Select(p => Js.Str(p.At("type")) == "text" && Js.Str(p.At("text")) is { } t ? t : ""));
    }

    public async Task<Completion> CompleteAsync(CompleteRequest request, CancellationToken cancellationToken = default)
    {
        var body = new JsonObject
        {
            ["model"] = request.Model,
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "system", ["content"] = request.System }, new JsonObject { ["role"] = "user", ["content"] = request.Prompt }),
            [_maxField] = request.MaxTokens
        };
        if (request.Temperature is { } t) body["temperature"] = t;
        // Only where it is known: a compatible server may ignore an unknown field or refuse it in its own words.
        if (!string.IsNullOrEmpty(request.Effort) && _effort) body["reasoning_effort"] = request.Effort;
        if (request.Json) body["response_format"] = new JsonObject { ["type"] = "json_object" };
        using var response = await _post.PostAsync(body, false, StepTimeout, cancellationToken).ConfigureAwait(false);
        var answer = Js.ParseJson(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false)) as JsonObject ?? new JsonObject();
        var choice = (answer["choices"] as JsonArray)?.FirstOrDefault();
        return new Completion(
            ProviderHttp.WithoutThinking(TextOf(choice.At("message").At("content"))),
            ProviderHttp.Num(answer.At("usage").At("prompt_tokens")),
            ProviderHttp.Num(answer.At("usage").At("completion_tokens")),
            Js.Str(answer["model"]) ?? request.Model);
    }

    public async IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest request, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var messages = new JsonArray(new JsonObject { ["role"] = "system", ["content"] = request.System });
        foreach (var m in request.Messages) messages.Add(new JsonObject { ["role"] = m.Role, ["content"] = m.Content });
        var body = new JsonObject
        {
            ["model"] = request.Model,
            ["messages"] = messages,
            ["stream"] = true,
            ["stream_options"] = new JsonObject { ["include_usage"] = true },
            [_maxField] = request.MaxTokens ?? 1024
        };
        if (request.Temperature is { } t) body["temperature"] = t;
        if (request.Tools.Count > 0)
        {
            body["tools"] = new JsonArray(request.Tools.Select(tool => (JsonNode?)new JsonObject
            {
                ["type"] = "function",
                ["function"] = new JsonObject { ["name"] = tool.Name, ["description"] = tool.Description, ["parameters"] = tool.Schema.DeepClone() }
            }).ToArray());
        }
        using var response = await _post.PostAsync(body, true, null, cancellationToken).ConfigureAwait(false);
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);

        double? inputTokens = null, outputTokens = null;
        var calls = new SortedDictionary<double, (string Name, string Args)>();
        var visible = ProviderHttp.ThinkingFilter();
        List<StreamChunk> Flush()
        {
            var output = calls.Values.Where(c => c.Name.Length > 0).Select(c => StreamChunk.Tool(c.Name, ProviderHttp.ToolInput(c.Args))).ToList();
            calls.Clear();
            return output;
        }

        await foreach (var data in ProviderHttp.ReadSse(stream, cancellationToken).ConfigureAwait(false))
        {
            if (data.Trim() == "[DONE]") break;
            if (!Js.TryParseJson(data, out var node) || node is not JsonObject chunk) continue;
            if (chunk["error"] is { } error && !(error is JsonValue v && v.TryGetValue<bool>(out var b) && !b))
            {
                throw new ProviderException($"{Name}: {Js.Str(error.At("message")) ?? "stream error"}");
            }
            if (chunk["usage"] is JsonObject usage)
            {
                inputTokens = ProviderHttp.Num(usage["prompt_tokens"]) ?? inputTokens;
                outputTokens = ProviderHttp.Num(usage["completion_tokens"]) ?? outputTokens;
            }
            if ((chunk["choices"] as JsonArray)?.FirstOrDefault() is not JsonObject choice) continue;
            var delta = choice["delta"];
            var text = visible(TextOf(delta.At("content")));
            if (text.Length > 0) yield return StreamChunk.Delta(text);
            if (delta.At("tool_calls") is JsonArray toolCalls)
            {
                foreach (var call in toolCalls)
                {
                    var index = Js.TryNumber(call.At("index"), out var n) ? n : 0;
                    var entry = calls.TryGetValue(index, out var had) ? had : ("", "");
                    if (Js.Str(call.At("function").At("name")) is { Length: > 0 } fn) entry.Item1 += fn;
                    if (Js.Str(call.At("function").At("arguments")) is { Length: > 0 } args) entry.Item2 += args;
                    calls[index] = entry;
                }
            }
            var finish = choice["finish_reason"];
            if (finish is not null && !(Js.Str(finish) == "") && !(finish is JsonValue fv && fv.TryGetValue<bool>(out var fb) && !fb))
            {
                foreach (var c in Flush()) yield return c;
            }
        }
        foreach (var c in Flush()) yield return c;
        yield return StreamChunk.Usage(inputTokens, outputTokens);
    }
}

/// <summary>Providers known by name: their OpenAI-compatible address and settings.</summary>
public static class ProviderPresets
{
    public sealed record Preset(string? BaseUrl, string? MaxTokensField = null, bool? Effort = null, string? KeyHeader = null);

    /// <summary>A null BaseUrl is the customer's own (Azure, Bedrock) and has to be given.</summary>
    public static readonly IReadOnlyDictionary<string, Preset> All = new Dictionary<string, Preset>
    {
        ["openai"] = new("https://api.openai.com/v1", "max_completion_tokens", true),
        ["gemini"] = new("https://generativelanguage.googleapis.com/v1beta/openai", null, true),
        ["azure"] = new(null, "max_completion_tokens", true, "api-key"),
        ["bedrock"] = new(null),
        ["mistral"] = new("https://api.mistral.ai/v1"),
        ["groq"] = new("https://api.groq.com/openai/v1"),
        ["deepseek"] = new("https://api.deepseek.com/v1"),
        ["xai"] = new("https://api.x.ai/v1"),
        ["cohere"] = new("https://api.cohere.ai/compatibility/v1"),
        ["moonshot"] = new("https://api.moonshot.ai/v1"),
        ["qwen"] = new("https://dashscope-intl.aliyuncs.com/compatible-mode/v1"),
        ["zai"] = new("https://api.z.ai/api/paas/v4"),
        ["cerebras"] = new("https://api.cerebras.ai/v1"),
        ["together"] = new("https://api.together.xyz/v1"),
        ["fireworks"] = new("https://api.fireworks.ai/inference/v1"),
        ["nvidia"] = new("https://integrate.api.nvidia.com/v1"),
        ["huggingface"] = new("https://router.huggingface.co/v1"),
        ["openrouter"] = new("https://openrouter.ai/api/v1"),
        ["vercel"] = new("https://ai-gateway.vercel.sh/v1")
    };
}
