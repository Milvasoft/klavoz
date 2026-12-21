using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Klavoz.Server.Providers;
using Xunit;

namespace Klavoz.Server.Tests;

/// <summary>Anthropic and OpenAI over a fake handler: no network, no keys.</summary>
public class ProviderTests
{
    private sealed class Fake : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, JsonObject, HttpResponseMessage> _answer;
        public readonly List<(HttpRequestMessage Request, JsonObject Body)> Sent = new();

        public Fake(Func<HttpRequestMessage, JsonObject, HttpResponseMessage> answer) => _answer = answer;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = Js.ParseJson(await request.Content!.ReadAsStringAsync(cancellationToken))!.AsObject();
            Sent.Add((request, body));
            return _answer(request, body);
        }
    }

    private static HttpResponseMessage Json(int status, string json) =>
        new((HttpStatusCode)status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private static HttpResponseMessage Sse(params string[] events) =>
        new(HttpStatusCode.OK) { Content = new StringContent(string.Concat(events), Encoding.UTF8, "text/event-stream") };

    private static string Header(HttpRequestMessage r, string name) =>
        r.Headers.TryGetValues(name, out var v) ? string.Join(",", v) : "";

    private static async Task<List<StreamChunk>> Collect(IAsyncEnumerable<StreamChunk> stream)
    {
        var list = new List<StreamChunk>();
        await foreach (var c in stream) list.Add(c);
        return list;
    }

    private static void Same(StreamChunk expected, StreamChunk actual)
    {
        Assert.Equal(expected with { Input = null }, actual with { Input = null });
        Golden.Equal(expected.Input, actual.Input);
    }

    [Fact]
    public async Task AnthropicComplete()
    {
        var fake = new Fake((_, _) => Json(200,
            "{\"content\":[{\"type\":\"thinking\"},{\"type\":\"text\",\"text\":\"{\\\"target\\\":\"},{\"type\":\"text\",\"text\":\"null}\"}],\"usage\":{\"input_tokens\":10,\"cache_read_input_tokens\":100,\"output_tokens\":5},\"model\":\"claude-x\"}"));
        var p = new AnthropicProvider("sk-test", "https://example.test/", new HttpClient(fake));
        var c = await p.CompleteAsync(new CompleteRequest { Model = "claude-x", System = "S", Prompt = "P", MaxTokens = 50, Temperature = 0, Effort = "low", Json = true });
        Assert.Equal("{\"target\":null}", c.Text);
        Assert.Equal(110, c.InputTokens);
        Assert.Equal(20, c.BilledInputTokens!.Value, 6);
        Assert.Equal(5, c.OutputTokens);
        var (request, body) = fake.Sent[0];
        Assert.Equal("https://example.test/v1/messages", request.RequestUri!.ToString());
        Assert.Equal("sk-test", Header(request, "x-api-key"));
        Assert.Equal("2023-06-01", Header(request, "anthropic-version"));
        Golden.Equal(Js.ParseJson("[{\"type\":\"text\",\"text\":\"S\",\"cache_control\":{\"type\":\"ephemeral\"}}]"), body["system"]);
        Golden.Equal(Js.ParseJson("{\"effort\":\"low\"}"), body["output_config"]);
        Golden.Equal(0, body["temperature"]);
    }

    [Fact]
    public async Task ARefusedSettingIsDroppedAndRemembered()
    {
        var fake = new Fake((_, body) => body.ContainsKey("temperature")
            ? Json(400, "{\"error\":{\"message\":\"temperature is deprecated for this model\"}}")
            : Json(200, "{\"content\":[{\"type\":\"text\",\"text\":\"ok\"}],\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}"));
        var p = new AnthropicProvider("k", "https://example.test", new HttpClient(fake));
        var request = new CompleteRequest { Model = "m", System = "S", Prompt = "P", MaxTokens = 5, Temperature = 0 };
        Assert.Equal("ok", (await p.CompleteAsync(request)).Text);
        Assert.Equal("ok", (await p.CompleteAsync(request)).Text);
        Assert.Equal(new[] { true, false, false }, fake.Sent.Select(s => s.Body.ContainsKey("temperature")));
    }

    [Fact]
    public async Task AnErrorIsAProviderException()
    {
        var fake = new Fake((_, _) => new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("bad key") });
        var p = new OpenAIProvider("openai", "k", "https://example.test/v1", client: new HttpClient(fake));
        var e = await Assert.ThrowsAsync<ProviderException>(() => p.CompleteAsync(new CompleteRequest { Model = "m", System = "S", Prompt = "P", MaxTokens = 5 }));
        Assert.Equal(401, e.Status);
        Assert.Contains("openai answered 401: bad key", e.Message);
    }

    [Fact]
    public async Task AnthropicStreamWithATool()
    {
        var fake = new Fake((_, _) => Sse(
            "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":12,\"output_tokens\":1}}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Let me \"}}\r\n\r\n",
            ": keep-alive\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"show you.\"}}\n\n",
            "data: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"name\":\"show_me\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"goal\\\":\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"add\\\"}\"}}\n\n",
            "data: {\"type\":\"content_block_stop\",\"index\":1}\n\n",
            "data: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":30}}\n\n"));
        var p = new AnthropicProvider("k", "https://example.test", new HttpClient(fake));
        var chunks = await Collect(p.StreamAsync(new StreamRequest
        {
            Model = "m", System = "S", Messages = new[] { new ChatMessage("user", "how?") }, Tools = new[] { ChatTool.ShowMe }
        }));
        var expected = new[]
        {
            StreamChunk.Delta("Let me "), StreamChunk.Delta("show you."), StreamChunk.Tool("show_me", new JsonObject { ["goal"] = "add" }), StreamChunk.Usage(12, 30)
        };
        Assert.Equal(expected.Length, chunks.Count);
        for (var i = 0; i < expected.Length; i++) Same(expected[i], chunks[i]);
        var body = fake.Sent[0].Body;
        Golden.Equal(Protocol.ShowMeSchema, body["tools"]![0]!["input_schema"]);
        Golden.Equal(true, body["stream"]);
    }

    private static string Chunk(JsonObject? delta, string? finish = null, JsonObject? usage = null)
    {
        var o = new JsonObject
        {
            ["choices"] = delta is null ? new JsonArray() : new JsonArray(new JsonObject { ["delta"] = delta, ["finish_reason"] = finish })
        };
        if (usage is not null) o["usage"] = usage;
        return $"data: {Js.Stringify(o)}\n\n";
    }

    [Fact]
    public async Task OpenAIStreamWithThinkingAndToolCalls()
    {
        JsonObject Call(string name, string args) => new()
        {
            ["tool_calls"] = new JsonArray(new JsonObject { ["index"] = 0, ["function"] = new JsonObject { ["name"] = name, ["arguments"] = args } })
        };
        var fake = new Fake((_, _) => Sse(
            Chunk(new JsonObject { ["content"] = "<thi" }),
            Chunk(new JsonObject { ["content"] = "nk>hmm</think> Hi" }),
            Chunk(new JsonObject { ["content"] = " there" }),
            Chunk(Call("show_", "{\"go")),
            Chunk(Call("me", "al\":\"x\"}"), "tool_calls"),
            Chunk(null, usage: new JsonObject { ["prompt_tokens"] = 7, ["completion_tokens"] = 3 }),
            "data: [DONE]\n\n"));
        var p = new OpenAIProvider("ollama", null, "http://localhost:11434/v1", client: new HttpClient(fake));
        var chunks = await Collect(p.StreamAsync(new StreamRequest
        {
            Model = "llama", System = "S", Messages = new[] { new ChatMessage("user", "hi") }, Tools = new[] { ChatTool.ShowMe }, MaxTokens = 99
        }));
        var expected = new[]
        {
            StreamChunk.Delta("Hi"), StreamChunk.Delta(" there"), StreamChunk.Tool("show_me", new JsonObject { ["goal"] = "x" }), StreamChunk.Usage(7, 3)
        };
        Assert.Equal(expected.Length, chunks.Count);
        for (var i = 0; i < expected.Length; i++) Same(expected[i], chunks[i]);
        var (request, body) = fake.Sent[0];
        Golden.Equal(99, body["max_tokens"]);
        Assert.Null(request.Headers.Authorization);
        Assert.Equal("show_me", Js.Str(body["tools"]![0]!["function"]!["name"]));
    }

    [Fact]
    public async Task OpenAICompleteFields()
    {
        var fake = new Fake((_, _) => Json(200, "{\"choices\":[{\"message\":{\"content\":\"<think>x</think>\\n{}\"}}],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":4}}"));
        var p = new OpenAIProvider("openai", "sk", client: new HttpClient(fake));
        var c = await p.CompleteAsync(new CompleteRequest { Model = "gpt", System = "S", Prompt = "P", MaxTokens = 10, Temperature = 0, Effort = "low", Json = true });
        var (request, body) = fake.Sent[0];
        Assert.Equal("{}", c.Text);
        Assert.Equal(3, c.InputTokens);
        Assert.Equal("https://api.openai.com/v1/chat/completions", request.RequestUri!.ToString());
        Assert.Equal("Bearer sk", Header(request, "authorization"));
        Golden.Equal(10, body["max_completion_tokens"]);
        Golden.Equal("low", body["reasoning_effort"]);
        Golden.Equal(Js.ParseJson("{\"type\":\"json_object\"}"), body["response_format"]);
    }

    [Fact]
    public void Thinking()
    {
        Assert.Equal("answer", ProviderHttp.WithoutThinking("  <think>a\nb</think>\n answer"));
        Assert.Equal("", ProviderHttp.WithoutThinking("<think>never closed"));
        var f = ProviderHttp.ThinkingFilter();
        Assert.Equal(new[] { "", "", "", "A", "B" }, new[] { "<", "think>", "x</think>", "A", "B" }.Select(f));
        Assert.Equal("Hello", ProviderHttp.ThinkingFilter()("Hello"));
    }
}
