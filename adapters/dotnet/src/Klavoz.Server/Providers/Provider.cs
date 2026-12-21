using System.Text.Json.Nodes;

namespace Klavoz.Server.Providers;

/// <summary>A model provider: one call for a tour step, one streamed call for the chat.</summary>
public interface IKlavozProvider
{
    string Name { get; }

    Task<Completion> CompleteAsync(CompleteRequest request, CancellationToken cancellationToken = default);

    /// <summary>Text deltas and tool calls as they come, then one usage chunk.</summary>
    IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest request, CancellationToken cancellationToken = default);
}

public sealed class CompleteRequest
{
    /// <summary>The provider's own model name (without the provider prefix).</summary>
    public string Model { get; init; } = "";
    public string System { get; init; } = "";
    public string Prompt { get; init; } = "";
    public int MaxTokens { get; init; }
    public double? Temperature { get; init; }

    /// <summary>How much a thinking model should think: low, medium or high.</summary>
    public string? Effort { get; init; }

    /// <summary>Ask for a JSON object answer where the provider supports it.</summary>
    public bool Json { get; init; }

    /// <summary>The structured tour request behind the prompt, for providers that read it (the mock).</summary>
    public TourNextRequest? Tour { get; init; }
    public AppKnowledge? Knowledge { get; init; }
}

public sealed record Completion(string Text, double? InputTokens, double? OutputTokens, string Model, double? BilledInputTokens = null);

/// <summary>The show_me tool: the chat model calls it to start a tour.</summary>
public sealed record ChatTool(string Name, string Description, JsonObject Schema)
{
    public static ChatTool ShowMe => new(Protocol.ShowMeName, Protocol.ShowMeDescription, Protocol.ShowMeSchema);
}

public sealed class StreamRequest
{
    public string Model { get; init; } = "";
    public string System { get; init; } = "";
    public IReadOnlyList<ChatMessage> Messages { get; init; } = Array.Empty<ChatMessage>();
    public IReadOnlyList<ChatTool> Tools { get; init; } = Array.Empty<ChatTool>();
    public double? Temperature { get; init; }
    public int? MaxTokens { get; init; }
}

/// <summary>delta (Text), tool (Name, Input) or usage (InputTokens, OutputTokens).</summary>
public sealed record StreamChunk(string Type, string? Text = null, string? Name = null, JsonObject? Input = null, double? InputTokens = null, double? OutputTokens = null)
{
    public static StreamChunk Delta(string text) => new("delta", Text: text);

    public static StreamChunk Tool(string name, JsonObject input) => new("tool", Name: name, Input: input);

    public static StreamChunk Usage(double? inputTokens, double? outputTokens) => new("usage", InputTokens: inputTokens, OutputTokens: outputTokens);
}

/// <summary>A provider call that failed; Status is the upstream HTTP status when there was one.</summary>
public sealed class ProviderException : Exception
{
    public ProviderException(string message, int? status = null, Exception? inner = null) : base(message, inner) => Status = status;

    public int? Status { get; }
}
