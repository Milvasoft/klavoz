using Klavoz.Server.Providers;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

namespace Klavoz.Server;

/// <summary>What MapKlavoz serves: the app, the models, the keys and the limits.</summary>
public sealed class KlavozOptions
{
    /// <summary>App description, goal hints and places. AppKnowledge.Load("klavoz.config.json") reads the Node server's config file.</summary>
    public AppKnowledge? Knowledge { get; set; }

    public KlavozProviders Providers { get; set; } = new();

    /// <summary>Offered models (ids provider/model), with an optional price per million tokens. Anthropic needs none.</summary>
    public List<ModelOption>? Models { get; set; }

    /// <summary>The chat's default model.</summary>
    public string? DefaultModel { get; set; }

    /// <summary>The tour steps' default model (a fast, cheap one: the first haiku when not set).</summary>
    public string? TourModel { get; set; }

    /// <summary>No keys: open (development). A public key allows config, tour and chat; an admin key also stats.</summary>
    public KlavozKeys Keys { get; set; } = new();

    /// <summary>Null (default) allows every origin. Add "chrome-extension://*" to let the Klavoz Chrome extension in.</summary>
    public List<string>? AllowedOrigins { get; set; }

    /// <summary>Limits on the requests that call a model; on by default, null turns them all off. Admin keys are not limited.</summary>
    public KlavozLimits? Limits { get; set; } = new();

    /// <summary>
    /// Behind a reverse proxy: how many proxies to trust for X-Forwarded-For. 0 (default) uses the connection's address
    /// (which, behind a proxy, is the proxy itself, unless ForwardedHeaders middleware already set it).
    /// </summary>
    public int TrustProxy { get; set; }

    /// <summary>Server-side names from the user's own data (keyed by kind), merged with the browser's.</summary>
    public Func<HttpContext, Task<IDictionary<string, IEnumerable<string>>?>>? UserData { get; set; }

    /// <summary>Default: the app's ILoggerFactory, category "Klavoz".</summary>
    public ILogger? Logger { get; set; }

    /// <summary>For the providers' calls. Default: one shared HttpClient.</summary>
    public HttpClient? HttpClient { get; set; }
}

public sealed class KlavozKeys
{
    public List<string> Public { get; set; } = new();
    public List<string> Admin { get; set; } = new();
}

/// <summary>The model providers. Model ids are provider/model.</summary>
public sealed class KlavozProviders
{
    public ProviderKey? Anthropic { get; set; }
    public ProviderKey? OpenAI { get; set; }

    /// <summary>
    /// Other providers known by name: gemini, azure, bedrock, mistral, groq, deepseek, xai, cohere, moonshot, qwen, zai,
    /// cerebras, together, fireworks, nvidia, huggingface, openrouter, vercel. Azure and Bedrock need their BaseUrl.
    /// </summary>
    public Dictionary<string, ProviderKey> Named { get; set; } = new();

    /// <summary>OpenAI-compatible servers, such as new("ollama", "http://localhost:11434/v1").</summary>
    public List<CompatibleProvider> Compatible { get; set; } = new();

    /// <summary>The deterministic mock model (mock/mock), no key needed.</summary>
    public bool Mock { get; set; }

    /// <summary>Your own providers, keyed by the prefix of their model ids.</summary>
    public Dictionary<string, IKlavozProvider> Custom { get; set; } = new();
}

public sealed record ProviderKey(string ApiKey, string? BaseUrl = null);

public sealed record CompatibleProvider(string Name, string BaseUrl, string? ApiKey = null);
