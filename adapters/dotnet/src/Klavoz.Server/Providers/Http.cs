using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Klavoz.Server.Providers;

/// <summary>What the providers share: posting JSON, reading server-sent events, hiding a model's thinking.</summary>
internal static class ProviderHttp
{
    private const string W = Js.WsClass;
    private static readonly Regex Think = new($"^[{W}]*<think>[\\s\\S]*?(</think>[{W}]*|\\z)", RegexOptions.CultureInvariant);

    /// <summary>The answer without the reasoning some open models write in front of it as &lt;think&gt;...&lt;/think&gt;.</summary>
    public static string WithoutThinking(string text) => Think.Replace(text, "", 1);

    /// <summary>The same for a stream: holds the text back while it can still be reasoning.</summary>
    public static Func<string, string> ThinkingFilter()
    {
        var held = "";
        var passed = false;
        return text =>
        {
            if (passed) return text;
            held += text;
            var start = Js.TrimStart(held);
            var holding = start.StartsWith("<think>", StringComparison.Ordinal) ? !start.Contains("</think>", StringComparison.Ordinal) : "<think>".StartsWith(start, StringComparison.Ordinal);
            if (holding) return "";
            passed = true;
            return WithoutThinking(held);
        };
    }

    /// <summary>node?.[key] for any JSON: null unless node is an object.</summary>
    public static JsonNode? At(this JsonNode? node, string key) => (node as JsonObject)?[key];

    public static double? Num(JsonNode? v) => Js.TryNumber(v, out var d) && double.IsFinite(d) ? d : null;

    public static JsonObject ToolInput(string text)
    {
        var trimmed = Js.Trim(text);
        return Js.TryParseJson(trimmed.Length > 0 ? trimmed : "{}", out var v) && v is JsonObject o ? o : new JsonObject();
    }

    /// <summary>The data of each server-sent event.</summary>
    public static async IAsyncEnumerable<string> ReadSse(Stream body, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        using var reader = new StreamReader(body, Encoding.UTF8);
        var buffer = new StringBuilder();
        var data = new List<string>();
        var chars = new char[4096];

        string? Line(string raw)
        {
            var text = raw.EndsWith('\r') ? raw[..^1] : raw;
            if (text.Length == 0)
            {
                var output = data.Count > 0 ? string.Join("\n", data) : null;
                data.Clear();
                return output;
            }
            if (text[0] == ':') return null;
            var colon = text.IndexOf(':');
            var field = colon < 0 ? text : text[..colon];
            var value = colon < 0 ? "" : text[(colon + 1)..];
            if (value.StartsWith(' ')) value = value[1..];
            if (field == "data") data.Add(value);
            return null;
        }

        while (true)
        {
            var n = await reader.ReadAsync(chars.AsMemory(), cancellationToken).ConfigureAwait(false);
            if (n == 0) break;
            buffer.Append(chars, 0, n);
            var text = buffer.ToString();
            var start = 0;
            int i;
            while ((i = text.IndexOf('\n', start)) >= 0)
            {
                var ev = Line(text[start..i]);
                start = i + 1;
                if (ev is not null) yield return ev;
            }
            buffer.Clear().Append(text, start, text.Length - start);
        }
        if (buffer.Length > 0 && Line(buffer.ToString()) is { } last) yield return last;
        if (Line("") is { } end) yield return end;
    }
}

/// <summary>
/// POSTs JSON for models that differ in what they accept: newer ones refuse temperature, older ones refuse effort. A 400
/// that names such a setting is sent again without it, and the model is remembered, so only the first call pays for it.
/// </summary>
internal sealed class AdaptivePost
{
    private const string W = Js.WsClass;

    private static readonly (string Field, Regex Named)[] Optional =
    {
        ("temperature", new Regex("temperature", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)),
        ("output_config", new Regex("output_config|effort", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)),
        ("reasoning_effort", new Regex("reasoning_effort|effort", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)),
        ("response_format", new Regex("response_format|json_object|json mode", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)),
        ("stream_options", new Regex("stream_options", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)),
        // A model without tools still answers; it just cannot start a tour from the chat.
        ("tools", new Regex(
            $"(tools?|function calling){Js.B}.*(not|n't|un)[{W}]?[A-Za-z0-9_]*[{W}]?support|(not|n't|un)[{W}]?support[A-Za-z0-9_]*.*(tools?{Js.B}|function calling)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
    };

    private static readonly string[] Length = { "max_tokens", "max_completion_tokens" };
    private static readonly Regex LengthRefused = new($"max_completion_tokens|max_tokens.*(not|un)[{W}]?(support|known|recogni|expected)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private readonly string _provider;
    private readonly Func<string> _url;
    private readonly Func<IEnumerable<KeyValuePair<string, string>>> _headers;
    private readonly Func<HttpClient> _client;
    private readonly Dictionary<string, HashSet<string>> _refused = new();

    public AdaptivePost(string provider, Func<string> url, Func<IEnumerable<KeyValuePair<string, string>>> headers, Func<HttpClient> client)
    {
        _provider = provider;
        _url = url;
        _headers = headers;
        _client = client;
    }

    private async Task<HttpResponseMessage> Send(JsonObject body, bool stream, TimeSpan? timeout, CancellationToken cancellationToken)
    {
        using var message = new HttpRequestMessage(HttpMethod.Post, _url())
        {
            Content = new StringContent(Js.Stringify(body), Encoding.UTF8)
        };
        message.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        foreach (var (k, v) in _headers()) message.Headers.TryAddWithoutValidation(k, v);
        using var limit = timeout is { } t ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken) : null;
        if (timeout is { } after) limit!.CancelAfter(after);
        HttpResponseMessage response;
        try
        {
            response = await _client().SendAsync(message, stream ? HttpCompletionOption.ResponseHeadersRead : HttpCompletionOption.ResponseContentRead, limit?.Token ?? cancellationToken).ConfigureAwait(false);
        }
        catch (Exception e) when (!cancellationToken.IsCancellationRequested && e is HttpRequestException or TaskCanceledException)
        {
            throw new ProviderException($"{_provider}: {(e is TaskCanceledException ? "the call timed out" : e.Message)}", null, e);
        }
        if (response.IsSuccessStatusCode) return response;
        string detail;
        try
        {
            detail = Js.Slice(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false), 300);
        }
        catch
        {
            detail = "";
        }
        var status = (int)response.StatusCode;
        response.Dispose();
        throw new ProviderException($"{_provider} answered {status}{(detail.Length > 0 ? $": {detail}" : "")}", status);
    }

    public async Task<HttpResponseMessage> PostAsync(JsonObject body, bool stream, TimeSpan? timeout, CancellationToken cancellationToken)
    {
        var model = Js.Str(body["model"]) ?? "";
        HashSet<string> known;
        lock (_refused) known = _refused.TryGetValue(model, out var k) ? new HashSet<string>(k) : new HashSet<string>();
        var send = body.DeepClone().AsObject();

        void SwapLength()
        {
            var from = Length.FirstOrDefault(f => send.ContainsKey(f));
            if (from is null) return;
            var value = send[from];
            send.Remove(from);
            send[from == Length[0] ? Length[1] : Length[0]] = value;
        }

        foreach (var field in known)
        {
            if (field == "length") SwapLength();
            else send.Remove(field);
        }
        while (true)
        {
            try
            {
                return await Send(send, stream, timeout, cancellationToken).ConfigureAwait(false);
            }
            catch (ProviderException e) when (e.Status is 400 or 422)
            {
                var field = Optional.FirstOrDefault(o => send.ContainsKey(o.Field) && o.Named.IsMatch(e.Message)).Field;
                if (field is not null) send.Remove(field);
                else if (!known.Contains("length") && send.ContainsKey("messages") && LengthRefused.IsMatch(e.Message))
                {
                    field = "length";
                    SwapLength();
                }
                else throw;
                known.Add(field);
                lock (_refused) _refused[model] = new HashSet<string>(known);
            }
        }
    }
}
