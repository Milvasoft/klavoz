using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;
using Klavoz.Server.Providers;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Klavoz.Server.Tests;

/// <summary>MapKlavoz with the mock model: limits, stats, user data, mounting.</summary>
public class AppTests
{
    private const string KnowledgeJson =
        "{\"app\":{\"name\":\"Acme CRM\",\"description\":\"A small CRM.\"},\"goals\":[{\"id\":\"c\",\"match\":[\"contact\"],\"hint\":\"Contacts in the sidebar, then New contact.\",\"doneWhen\":\"the state says contact-saved\"}]}";

    private static AppKnowledge Knowledge => AppKnowledge.FromJson(Js.ParseJson(KnowledgeJson)!);

    private static JsonObject Tour(string state = "", double? screenMs = null)
    {
        var tour = Js.ParseJson(
            "{\"tourId\":\"t1\",\"goal\":\"How do I create a contact?\",\"mode\":\"tagged\",\"steps\":[],\"screen\":{\"route\":\"/dashboard\",\"title\":\"Dashboard\",\"state\":\"\",\"unmet\":[]," +
            "\"elements\":[{\"id\":\"e1\",\"role\":\"link\",\"label\":\"Deals\"},{\"id\":\"e2\",\"role\":\"link\",\"label\":\"Contacts\",\"tour\":\"nav-contacts\"}]}}")!.AsObject();
        tour["screen"]!["state"] = state;
        if (screenMs is { } ms) tour["screenMs"] = ms;
        return tour;
    }

    private sealed record Answer(int Status, IHeaderDictionary Headers, string Text)
    {
        public JsonNode? Json => Js.ParseJson(Text);
    }

    private sealed class Host : IAsyncDisposable
    {
        private readonly WebApplication _app;

        private Host(WebApplication app) => _app = app;

        public static async Task<Host> Start(Action<WebApplication> map)
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseTestServer();
            builder.Logging.ClearProviders();
            var app = builder.Build();
            map(app);
            await app.StartAsync();
            return new Host(app);
        }

        public static Task<Host> Start(KlavozOptions options, string prefix = "") => Start(app => app.MapKlavoz(prefix, options));

        public async Task<Answer> Call(string method, string path, JsonNode? body = null, IDictionary<string, string>? headers = null, string ip = "203.0.113.5")
        {
            var context = await _app.GetTestServer().SendAsync(c =>
            {
                c.Request.Method = method;
                var q = path.IndexOf('?');
                c.Request.Path = q < 0 ? path : path[..q];
                if (q >= 0) c.Request.QueryString = new QueryString(path[q..]);
                c.Connection.RemoteIpAddress = IPAddress.Parse(ip);
                foreach (var (k, v) in headers ?? new Dictionary<string, string>()) c.Request.Headers[k] = v;
                if (body is not null)
                {
                    c.Request.ContentType = "application/json";
                    c.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(Js.Stringify(body)));
                }
            });
            using var reader = new StreamReader(context.Response.Body);
            return new Answer(context.Response.StatusCode, context.Response.Headers, await reader.ReadToEndAsync());
        }

        public ValueTask DisposeAsync() => _app.DisposeAsync();
    }

    private static Dictionary<string, string> Bearer(string key) => new() { ["authorization"] = $"Bearer {key}" };

    [Fact]
    public async Task ATourWithTheMockModelAndItsStats()
    {
        await using var host = await Host.Start(new KlavozOptions { Knowledge = Knowledge, Providers = { Mock = true } });
        var step = (await host.Call("POST", "/v1/tour/next", Tour(screenMs: 40))).Json!;
        Assert.Equal("e2", Js.Str(step["target"]));
        Assert.Equal("route", Js.Str(step["waitFor"]));
        Assert.Equal("mock/mock", Js.Str(step["metrics"]!["model"]));
        await host.Call("POST", "/v1/tour/next", Tour("contact-saved"));
        var finish = await host.Call("POST", "/v1/tour/finish", Js.ParseJson("{\"tourId\":\"t1\",\"mode\":\"tagged\",\"outcome\":\"done\",\"goalReached\":true,\"steps\":2}"));
        Golden.Equal(Js.ParseJson("{\"ok\":true}"), finish.Json);
        var tagged = (await host.Call("GET", "/v1/tour/stats")).Json![0]!;
        Assert.Equal("tagged", Js.Str(tagged["mode"]));
        foreach (var (field, value) in new[] { ("started", 1), ("finished", 1), ("goalReached", 1), ("completionRate", 1), ("steps", 2), ("averageScreenMs", 20), ("cost", 0) })
        {
            Golden.Equal(value, tagged[field]);
        }
        Assert.True(Js.TryNumber(tagged["inputTokens"], out var input) && input > 0);
    }

    [Fact]
    public async Task NoProviderFallsBackToTheMock()
    {
        await using var host = await Host.Start(new KlavozOptions());
        Golden.Equal(Js.ParseJson("[{\"id\":\"mock/mock\",\"label\":\"Mock (no model)\",\"provider\":\"mock\"}]"), (await host.Call("GET", "/v1/config")).Json!["models"]);
    }

    [Fact]
    public void AnthropicGetsItsDefaultModelsAndTheHaikuForTours()
    {
        var server = new KlavozServer(new KlavozOptions { Providers = { Anthropic = new ProviderKey("sk") } });
        var config = server.Config();
        Assert.Equal(3, config["models"]!.AsArray().Count);
        Assert.Equal("anthropic/claude-haiku-5-5", server.TourModel);
        Golden.Equal(false, config["models"]![0]!["temperature"]);
    }

    [Fact]
    public async Task LimitsPerClientAndAdminKeys()
    {
        await using var host = await Host.Start(new KlavozOptions
        {
            Providers = { Mock = true },
            Keys = { Public = { "pk" }, Admin = { "ak" } },
            Limits = new KlavozLimits { PerMinute = 2, PerDay = 0, PerKeyPerDay = 0 }
        });
        var statuses = new List<int>();
        for (var i = 0; i < 3; i++) statuses.Add((await host.Call("POST", "/v1/tour/next", Tour(), Bearer("pk"))).Status);
        Assert.Equal(new[] { 200, 200, 429 }, statuses);
        var stopped = await host.Call("POST", "/v1/tour/next", Tour(), Bearer("pk"));
        Golden.Equal(Js.ParseJson("{\"error\":\"Too many requests. Wait a moment and try again.\"}"), stopped.Json);
        Assert.True(int.Parse(stopped.Headers["retry-after"]!) >= 1);
        Assert.Equal("Retry-After", stopped.Headers["access-control-expose-headers"]);
        // Another client, an admin key, and the config (no model call) are not stopped.
        Assert.Equal(200, (await host.Call("POST", "/v1/tour/next", Tour(), Bearer("pk"), "198.51.100.7")).Status);
        Assert.Equal(200, (await host.Call("POST", "/v1/tour/next", Tour(), Bearer("ak"))).Status);
        Assert.Equal(200, (await host.Call("GET", "/v1/config", headers: Bearer("pk"))).Status);
    }

    [Fact]
    public async Task TrustProxyReadsTheForwardedAddress()
    {
        await using var host = await Host.Start(new KlavozOptions
        {
            Providers = { Mock = true }, TrustProxy = 1, Limits = new KlavozLimits { PerMinute = 1, PerDay = 0, PerKeyPerDay = 0 }
        });
        var first = new Dictionary<string, string> { ["x-forwarded-for"] = "spoofed, 198.51.100.1" };
        Assert.Equal(200, (await host.Call("POST", "/v1/tour/next", Tour(), first, "10.0.0.2")).Status);
        Assert.Equal(429, (await host.Call("POST", "/v1/tour/next", Tour(), first, "10.0.0.2")).Status);
        var second = new Dictionary<string, string> { ["x-forwarded-for"] = "spoofed, 198.51.100.2" };
        Assert.Equal(200, (await host.Call("POST", "/v1/tour/next", Tour(), second, "10.0.0.2")).Status);
    }

    [Fact]
    public void TheKeyTotalCountsEveryClient()
    {
        var limiter = new RateLimiter(new KlavozLimits { PerMinute = 0, PerDay = 0, PerKeyPerDay = 2 });
        Assert.Null(limiter.Take("k", "198.51.100.1"));
        Assert.Null(limiter.Take("k", null));
        var hit = limiter.Take("k", "198.51.100.2");
        Assert.Equal(new LimitHit(86400, "key"), hit);
    }

    [Fact]
    public void LimitWindowsStartAgain()
    {
        double now = 0;
        var limiter = new RateLimiter(new KlavozLimits { PerMinute = 1, PerDay = 0, PerKeyPerDay = 0 }, () => now);
        Assert.Null(limiter.Take("", "198.51.100.1"));
        Assert.Equal("minute", limiter.Take("", "198.51.100.1")!.Scope);
        now = 60_000;
        Assert.Null(limiter.Take("", "198.51.100.1"));
    }

    [Fact]
    public void Addresses()
    {
        Assert.Equal("2001:db8:0:0::/64", RateLimiter.ClientOf("2001:db8:0:0:1::5"));
        Assert.Equal("2001:db8:0:0::/64", RateLimiter.ClientOf("[2001:DB8::1]"));
        Assert.Equal("203.0.113.9", RateLimiter.ClientOf("::ffff:203.0.113.9"));
        Assert.True(RateLimiter.IsLoopback("127.0.0.1") && RateLimiter.IsLoopback("::1") && !RateLimiter.IsLoopback("10.0.0.1"));
        Assert.Equal("c", RateLimiter.ForwardedIp("a, b, c", 1));
        Assert.Equal("b", RateLimiter.ForwardedIp("a, b, c", 2));
        Assert.Null(RateLimiter.ForwardedIp("a", 3));
        Assert.Throws<ArgumentException>(() => new RateLimiter(new KlavozLimits { PerMinute = -1 }));
    }

    private sealed class Capture : IKlavozProvider
    {
        public readonly List<string> Prompts = new();

        public string Name => "cap";

        public Task<Completion> CompleteAsync(CompleteRequest request, CancellationToken cancellationToken = default)
        {
            Prompts.Add(request.Prompt);
            return Task.FromResult(new Completion("{\"target\":\"e2\",\"text\":\"Go\",\"waitFor\":\"click\",\"done\":false}", 1, 1, "m"));
        }

        public async IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest request, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            await Task.Yield();
            yield return StreamChunk.Usage(1, 1);
        }
    }

    [Fact]
    public async Task UserDataReachesThePrompt()
    {
        var capture = new Capture();
        await using var host = await Host.Start(new KlavozOptions
        {
            Providers = { Custom = { ["cap"] = capture } },
            Models = new List<ModelOption> { new() { Id = "cap/m" } },
            Keys = { Public = { "pk" } },
            UserData = async context =>
            {
                await Task.Yield();
                Assert.Equal("Bearer pk", context.Request.Headers.Authorization.ToString());
                return new Dictionary<string, IEnumerable<string>> { ["connections"] = new[] { "server-side" } };
            }
        });
        Assert.Equal(200, (await host.Call("POST", "/v1/tour/next", Tour(), Bearer("pk"))).Status);
        Assert.Contains("<your-data>\nconnections: server-side\n</your-data>", capture.Prompts[0]);
    }

    [Fact]
    public async Task ChatStreamsEvents()
    {
        await using var host = await Host.Start(new KlavozOptions { Providers = { Mock = true } });
        var answer = await host.Call("POST", "/v1/chat", Js.ParseJson("{\"messages\":[{\"role\":\"user\",\"content\":\"How do I add a contact?\"}]}"));
        Assert.Equal("text/event-stream; charset=utf-8", answer.Headers.ContentType.ToString());
        var events = answer.Text.Split("\n\n").Where(b => b.StartsWith("data: ", StringComparison.Ordinal)).Select(b => Js.ParseJson(b[6..])!).ToList();
        Assert.Equal(Enumerable.Repeat("delta", 7).Concat(new[] { "tool", "done" }), events.Select(e => Js.Str(e["type"])));
        Golden.Equal(Js.ParseJson("{\"goal\":\"How do I add a contact?\"}"), events[^2]["input"]);
    }

    [Fact]
    public async Task MappedUnderAPrefixNextToOtherRoutes()
    {
        await using var host = await Host.Start(app =>
        {
            app.MapGet("/api/hello", () => "hi");
            app.MapKlavoz("klavoz/", options =>
            {
                options.Providers.Mock = true;
                options.AllowedOrigins = new List<string> { "https://app.example" };
            });
        });
        Assert.Equal("hi", (await host.Call("GET", "/api/hello")).Text);
        var health = await host.Call("GET", "/klavoz/health", headers: new Dictionary<string, string> { ["origin"] = "https://app.example" });
        Assert.Equal(200, health.Status);
        Assert.Equal("https://app.example", health.Headers["access-control-allow-origin"]);
        Assert.Equal(404, (await host.Call("GET", "/klavoz/nothing")).Status);
        Assert.Equal(403, (await host.Call("GET", "/klavoz/health", headers: new Dictionary<string, string> { ["origin"] = "https://evil.example" })).Status);
    }

    [Fact]
    public void KnowledgeLoadsTheNodeConfigFile()
    {
        var dir = Directory.CreateTempSubdirectory("klavoz-");
        try
        {
            File.WriteAllText(Path.Combine(dir.FullName, "klavoz.map.json"), "{\"places\":[{\"route\":\"/deals\",\"title\":\"Deals\"}]}");
            File.WriteAllText(Path.Combine(dir.FullName, "klavoz.config.json"),
                "{\"app\":{\"name\":\"Acme\"},\"goals\":[],\"places\":\"klavoz.map.json\",\"port\":8787}");
            var knowledge = AppKnowledge.Load(Path.Combine(dir.FullName, "klavoz.config.json"));
            Assert.Equal("Acme", knowledge.App?.Name);
            Assert.Single(knowledge.Places!);
            Assert.Equal("/deals", knowledge.Places![0].Route);
        }
        finally
        {
            dir.Delete(true);
        }
    }
}
