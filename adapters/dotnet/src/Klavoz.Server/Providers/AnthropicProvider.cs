using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;

namespace Klavoz.Server.Providers;

/// <summary>Anthropic Messages API over HttpClient.</summary>
public sealed class AnthropicProvider : IKlavozProvider
{
    private readonly AdaptivePost _post;

    /// <param name="apiKey">The Anthropic key.</param>
    /// <param name="baseUrl">Default https://api.anthropic.com</param>
    /// <param name="client">Default: a shared HttpClient.</param>
    public AnthropicProvider(string apiKey, string? baseUrl = null, HttpClient? client = null)
    {
        var url = (baseUrl ?? "https://api.anthropic.com").TrimEnd('/') + "/v1/messages";
        _post = new AdaptivePost("anthropic", () => url,
            () => new[] { new KeyValuePair<string, string>("x-api-key", apiKey), new KeyValuePair<string, string>("anthropic-version", "2023-06-01") },
            () => client ?? SharedHttp.Client);
    }

    public string Name => "anthropic";

    /// <summary>How long a step call may take. Default 60 seconds.</summary>
    public TimeSpan StepTimeout { get; init; } = TimeSpan.FromSeconds(60);

    public async Task<Completion> CompleteAsync(CompleteRequest request, CancellationToken cancellationToken = default)
    {
        var body = new JsonObject
        {
            ["model"] = request.Model,
            ["max_tokens"] = request.MaxTokens,
            // The instructions are the same for every step: cached, they cost a tenth from the second call on.
            ["system"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = request.System, ["cache_control"] = new JsonObject { ["type"] = "ephemeral" } }),
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = request.Prompt })
        };
        if (request.Temperature is { } t) body["temperature"] = t;
        if (!string.IsNullOrEmpty(request.Effort)) body["output_config"] = new JsonObject { ["effort"] = request.Effort };
        using var response = await _post.PostAsync(body, false, StepTimeout, cancellationToken).ConfigureAwait(false);
        var answer = Js.ParseJson(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false)) as JsonObject ?? new JsonObject();
        var text = string.Concat((answer["content"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().Where(b => Js.Str(b["type"]) == "text").Select(b => Js.Str(b["text"]) ?? ""));
        var usage = answer["usage"] as JsonObject;
        var fresh = ProviderHttp.Num(usage.At("input_tokens"));
        var read = ProviderHttp.Num(usage.At("cache_read_input_tokens")) ?? 0;
        var written = ProviderHttp.Num(usage.At("cache_creation_input_tokens")) ?? 0;
        return new Completion(
            text,
            fresh is null ? null : fresh + read + written,
            ProviderHttp.Num(usage.At("output_tokens")),
            Js.Str(answer["model"]) ?? request.Model,
            // Some models read the cache for less than a tenth; this is the most it costs.
            fresh is not null && (read != 0 || written != 0) ? fresh + read * 0.1 + written * 1.25 : null);
    }

    public async IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest request, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var body = new JsonObject
        {
            ["model"] = request.Model,
            ["max_tokens"] = request.MaxTokens ?? 1024,
            ["system"] = request.System,
            ["messages"] = new JsonArray(request.Messages.Select(m => (JsonNode?)new JsonObject { ["role"] = m.Role, ["content"] = m.Content }).ToArray()),
            ["stream"] = true
        };
        if (request.Temperature is { } t) body["temperature"] = t;
        if (request.Tools.Count > 0)
        {
            body["tools"] = new JsonArray(request.Tools.Select(tool => (JsonNode?)new JsonObject
            {
                ["name"] = tool.Name, ["description"] = tool.Description, ["input_schema"] = tool.Schema.DeepClone()
            }).ToArray());
        }
        using var response = await _post.PostAsync(body, true, null, cancellationToken).ConfigureAwait(false);
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);

        double? inputTokens = null, outputTokens = null;
        var tools = new Dictionary<string, (string Name, string Json)>();
        await foreach (var data in ProviderHttp.ReadSse(stream, cancellationToken).ConfigureAwait(false))
        {
            if (!Js.TryParseJson(data, out var node) || node is not JsonObject e) continue;
            var index = e["index"] is { } i ? Js.Stringify(i) : "";
            switch (Js.Str(e["type"]))
            {
                case "message_start":
                {
                    var usage = e.At("message").At("usage");
                    inputTokens = ProviderHttp.Num(usage.At("input_tokens")) ?? inputTokens;
                    outputTokens = ProviderHttp.Num(usage.At("output_tokens")) ?? outputTokens;
                    break;
                }
                case "content_block_start":
                    if (Js.Str(e.At("content_block").At("type")) == "tool_use") tools[index] = (Js.Str(e.At("content_block").At("name")) ?? "", "");
                    break;
                case "content_block_delta":
                {
                    var delta = e["delta"] as JsonObject;
                    var kind = Js.Str(delta.At("type"));
                    if (kind == "text_delta" && Js.Str(delta.At("text")) is { Length: > 0 } text) yield return StreamChunk.Delta(text);
                    else if (kind == "input_json_delta" && tools.TryGetValue(index, out var tool)) tools[index] = (tool.Name, tool.Json + (Js.Str(delta.At("partial_json")) ?? ""));
                    break;
                }
                case "content_block_stop":
                    if (tools.Remove(index, out var done)) yield return StreamChunk.Tool(done.Name, ProviderHttp.ToolInput(done.Json));
                    break;
                case "message_delta":
                    inputTokens = ProviderHttp.Num(e.At("usage").At("input_tokens")) ?? inputTokens;
                    outputTokens = ProviderHttp.Num(e.At("usage").At("output_tokens")) ?? outputTokens;
                    if (Js.Str(e.At("delta").At("stop_reason")) == "refusal") throw new ProviderException("anthropic: the model declined to answer");
                    break;
                case "error":
                    throw new ProviderException($"anthropic: {Js.Str(e.At("error").At("message")) ?? "stream error"}");
            }
        }
        yield return StreamChunk.Usage(inputTokens, outputTokens);
    }
}

internal static class SharedHttp
{
    public static readonly HttpClient Client = new() { Timeout = Timeout.InfiniteTimeSpan };
}
