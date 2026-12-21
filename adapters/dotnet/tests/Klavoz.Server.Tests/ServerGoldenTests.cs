using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;
using Klavoz.Server.Providers;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Klavoz.Server.Tests;

/// <summary>The port answers as the Node server does (adapters/shared/golden/server.json, written by packages/server).</summary>
public class ServerGoldenTests
{
    public static IEnumerable<object[]> TourNextCases => ValidationCases("tourNext");
    public static IEnumerable<object[]> TourFinishCases => ValidationCases("tourFinish");
    public static IEnumerable<object[]> ChatCases => ValidationCases("chat");
    public static IEnumerable<object[]> MockCases => Golden.Cases("server", "mock");
    public static IEnumerable<object[]> HttpCases => Golden.Cases("server", "http");

    private static IEnumerable<object[]> ValidationCases(string kind) =>
        Golden.Load("server")["validation"]![kind]!.AsArray().Select((c, i) => new object[] { kind, i, Js.Slice(Js.Stringify(c!["body"]), 60) });

    private static JsonObject Check(Func<JsonObject> read)
    {
        try
        {
            return new JsonObject { ["result"] = read() };
        }
        catch (KlavozHttpException e)
        {
            return new JsonObject { ["error"] = new JsonObject { ["status"] = e.Status, ["message"] = e.Message } };
        }
    }

    [Theory]
    [MemberData(nameof(TourNextCases))]
    [MemberData(nameof(TourFinishCases))]
    [MemberData(nameof(ChatCases))]
    public void Validation(string kind, int index, string label)
    {
        _ = label;
        var c = Golden.Load("server")["validation"]![kind]![index]!.AsObject();
        var body = c["body"];
        var actual = kind switch
        {
            "tourNext" => Check(() => Validate.TourNext(body).ToJson()),
            "tourFinish" => Check(() => Validate.TourFinish(body).ToJson()),
            _ => Check(() => Validate.Chat(body).ToJson())
        };
        var expected = c.DeepClone().AsObject();
        expected.Remove("body");
        Golden.Equal(expected, actual);
    }

    [Theory]
    [MemberData(nameof(MockCases))]
    public void MockStep(int index, string label)
    {
        _ = label;
        var c = Golden.Case("server", "mock", index);
        var request = Validate.TourNext(c["request"]);
        var knowledge = c["knowledge"] is { } k ? AppKnowledge.FromJson(k) : null;
        Golden.Equal(c["step"], MockProvider.Step(request, knowledge).ToJson());
    }

    /// <summary>Answers what the case says and keeps what it was asked.</summary>
    private sealed class Scripted : IKlavozProvider
    {
        private readonly Queue<JsonNode?> _answers;
        private readonly JsonArray _chunks;
        public readonly JsonArray Complete = new();
        public readonly JsonArray Stream = new();

        public Scripted(JsonObject script)
        {
            _answers = new Queue<JsonNode?>(script["complete"]?.AsArray().Select(a => a?.DeepClone()) ?? Enumerable.Empty<JsonNode?>());
            _chunks = script["stream"]?.AsArray() ?? new JsonArray();
        }

        public string Name => "script";

        public Task<Completion> CompleteAsync(CompleteRequest r, CancellationToken cancellationToken = default)
        {
            var call = new JsonObject
            {
                ["model"] = r.Model, ["system"] = r.System, ["prompt"] = r.Prompt, ["maxTokens"] = r.MaxTokens, ["temperature"] = r.Temperature,
                ["effort"] = r.Effort, ["json"] = r.Json, ["hasTour"] = r.Tour is not null
            };
            Complete.Add(call);
            var a = _answers.Count > 0 ? _answers.Dequeue() : "";
            if (a is JsonObject error) throw new InvalidOperationException(Js.Str(error["error"]));
            return Task.FromResult(new Completion(Js.Str(a) ?? "", 100, 20, r.Model));
        }

        public async IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest r, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            Stream.Add(new JsonObject
            {
                ["model"] = r.Model,
                ["system"] = r.System,
                ["messages"] = new JsonArray(r.Messages.Select(m => (JsonNode?)new JsonObject { ["role"] = m.Role, ["content"] = m.Content }).ToArray()),
                ["tools"] = new JsonArray(r.Tools.Select(t => (JsonNode?)t.Name).ToArray()),
                ["temperature"] = r.Temperature,
                ["maxTokens"] = r.MaxTokens
            });
            await Task.Yield();
            foreach (var c in _chunks.OfType<JsonObject>())
            {
                if (c["error"] is { } error) throw new InvalidOperationException(Js.Str(error));
                yield return Js.Str(c["type"]) switch
                {
                    "delta" => StreamChunk.Delta(Js.Str(c["text"]) ?? ""),
                    "tool" => StreamChunk.Tool(Js.Str(c["name"]) ?? "", c["input"]!.DeepClone().AsObject()),
                    _ => StreamChunk.Usage(Js.TryNumber(c["inputTokens"], out var i) ? i : null, Js.TryNumber(c["outputTokens"], out var o) ? o : null)
                };
            }
        }
    }

    private static JsonNode? Steady(JsonNode? value) => value switch
    {
        JsonArray a => new JsonArray(a.Select(Steady).ToArray()),
        JsonObject o => new JsonObject(o.Select(kv => new KeyValuePair<string, JsonNode?>(kv.Key, kv.Key == "modelMs" ? 0 : Steady(kv.Value)))),
        _ => value?.DeepClone()
    };

    private static List<string> Strings(JsonNode? list) => list?.AsArray().Select(Js.Str).OfType<string>().ToList() ?? new List<string>();

    private static (KlavozOptions Options, Scripted Script, string Prefix) Build(JsonObject c)
    {
        var o = c["options"]!.AsObject();
        var script = new Scripted(c["script"]!.AsObject());
        var options = new KlavozOptions
        {
            Knowledge = o["knowledge"] is { } k ? AppKnowledge.FromJson(k) : null,
            Providers = Js.IsTrue(o["mock"]) ? new KlavozProviders { Mock = true } : new KlavozProviders { Custom = { ["script"] = script } },
            Models = (o.ContainsKey("models") ? o["models"]!.AsArray() : Js.ParseJson(
                "[{\"id\":\"script/fast\",\"label\":\"Fast\",\"price\":{\"input\":1,\"output\":5}},{\"id\":\"script/big\",\"label\":\"Big\"}]")!.AsArray())
                .OfType<JsonObject>().Select(m => new ModelOption
                {
                    Id = Js.Str(m["id"])!,
                    Label = Js.Str(m["label"]),
                    Price = m["price"] is JsonObject p && Js.TryNumber(p["input"], out var i) && Js.TryNumber(p["output"], out var u) ? new ModelPrice(i, u) : null
                }).ToList(),
            TourModel = o.ContainsKey("tourModel") ? Js.Str(o["tourModel"]) : "script/fast",
            DefaultModel = o.ContainsKey("defaultModel") ? Js.Str(o["defaultModel"]) : "script/fast",
            Keys = new KlavozKeys { Public = Strings(o["keys"]?["public"]), Admin = Strings(o["keys"]?["admin"]) },
            AllowedOrigins = o["allowedOrigins"] is JsonArray origins ? Strings(origins) : null,
            Limits = null
        };
        if (o["userData"] is JsonObject data)
        {
            options.UserData = _ => Task.FromResult<IDictionary<string, IEnumerable<string>>?>(data.ToDictionary(kv => kv.Key, kv => (IEnumerable<string>)Strings(kv.Value)));
        }
        return (options, script, Js.Str(o["basePath"]) ?? "");
    }

    [Theory]
    [MemberData(nameof(HttpCases))]
    public async Task Http(int index, string name)
    {
        var c = Golden.Case("server", "http", index);
        var (options, script, prefix) = Build(c);
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders();
        await using var app = builder.Build();
        app.MapKlavoz(prefix, options);
        await app.StartAsync();
        var client = app.GetTestClient();

        var r = c["request"]!.AsObject();
        var message = new HttpRequestMessage(new HttpMethod(Js.Str(r["method"])!), Js.Str(r["path"]));
        byte[]? content = Js.TryNumber(r["rawBodyBytes"], out var size) ? Enumerable.Repeat((byte)'x', (int)size).ToArray()
            : Js.Str(r["rawBody"]) is { } raw ? Encoding.UTF8.GetBytes(raw)
            : r["body"] is { } json ? Encoding.UTF8.GetBytes(Js.Stringify(json)) : null;
        if (content is not null)
        {
            message.Content = new ByteArrayContent(content);
            message.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        }
        foreach (var (k, v) in r["headers"]?.AsObject() ?? new JsonObject()) message.Headers.TryAddWithoutValidation(k, Js.Str(v));
        var response = await client.SendAsync(message);
        var text = await response.Content.ReadAsStringAsync();
        var expected = c["response"]!.AsObject();

        if (name == "outside the base path")
        {
            // Outside the prefix ASP.NET answers on its own, without the Klavoz endpoint.
            Assert.Equal(404, (int)response.StatusCode);
            return;
        }
        Assert.Equal(Js.TryNumber(expected["status"], out var status) ? (int)status : 0, (int)response.StatusCode);
        var headers = new JsonObject();
        // NonValidated: as sent, not parsed and written again by HttpClient.
        foreach (var (k, v) in response.Headers.NonValidated.Concat(response.Content.Headers.NonValidated))
        {
            if (!k.Equals("content-length", StringComparison.OrdinalIgnoreCase)) headers[k.ToLowerInvariant()] = string.Join(", ", v);
        }
        Golden.Equal(expected["headers"], headers);
        if (Js.Str(r["method"]) == "HEAD") Assert.Equal("", text);
        else if (expected.ContainsKey("events"))
        {
            var events = new JsonArray(text.Split("\n\n").Where(b => b.StartsWith("data: ", StringComparison.Ordinal)).Select(b => Steady(Js.ParseJson(b[6..]))).ToArray());
            Golden.Equal(expected["events"], events);
        }
        else Golden.Equal(expected["body"], text.Length > 0 ? Steady(Js.ParseJson(text)) : null);

        Golden.Equal(c["calls"]!["complete"], script.Complete);
        Golden.Equal(c["calls"]!["stream"], script.Stream);
    }
}
