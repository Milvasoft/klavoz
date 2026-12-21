using System.Text;
using System.Text.Json.Nodes;

namespace Klavoz.Server;

/// <summary>An answer with an HTTP status and a message for the client.</summary>
public sealed class KlavozHttpException : Exception
{
    public KlavozHttpException(int status, string message) : base(message) => Status = status;

    public int Status { get; }
}

/// <summary>Port of packages/server/src/validate.ts: request bodies are read and cut the way the Node server does it.</summary>
public static class Validate
{
    public const int MaxBody = 256 * 1024;
    private const int MaxChatMessages = 30;
    private const int MaxMessageChars = 8 * 1024;
    private static readonly string[] Outcomes = { "done", "offtrack", "skipped", "timeout" };
    private static readonly string[] EndOutcomes = { "done", "closed", "limit", "error", "restarted", "goal" };

    /// <summary>The JSON of a body of at most MaxBody bytes (any content type, so navigator.sendBeacon works).</summary>
    public static JsonNode? ReadJson(byte[] body)
    {
        if (body.Length > MaxBody) throw new KlavozHttpException(413, $"The body is larger than {MaxBody / 1024} KB.");
        var text = Encoding.UTF8.GetString(body);
        if (text.Length > 0 && text[0] == '\uFEFF') text = text.Substring(1);
        if (Js.Trim(text).Length == 0) throw new KlavozHttpException(400, "A JSON body is required.");
        try
        {
            return Js.ParseJson(text);
        }
        catch (FormatException)
        {
            throw new KlavozHttpException(400, "The body is not valid JSON.");
        }
    }

    private static string Str(JsonNode? v, int max)
    {
        if (Js.Str(v) is { } s) return Js.Slice(s, max);
        return Js.TryNumber(v, out var d) ? Js.Number(d) : "";
    }

    private static string Mode(JsonNode? v)
    {
        var s = Js.Str(v);
        if (v is null || s == "") return "untagged";
        if (s is "tagged" or "untagged") return s;
        throw new KlavozHttpException(400, "mode must be tagged or untagged.");
    }

    public static Dictionary<string, List<string>>? UserData(JsonNode? v)
    {
        if (v is not JsonObject o) return null;
        var output = new Dictionary<string, List<string>>();
        foreach (var (kind, names) in o.Take(20))
        {
            if (names is not JsonArray list) continue;
            var kept = list.Select(Js.Str).Where(n => n is not null && Js.Trim(n).Length > 0).Take(50).Select(n => Js.Slice(n!, 120)).ToList();
            if (kept.Count > 0) output[Js.Slice(kind, 60)] = kept;
        }
        return output.Count > 0 ? output : null;
    }

    /// <summary>Copies names from the user's own data, keeping their order.</summary>
    public static Dictionary<string, List<string>>? UserData(IEnumerable<KeyValuePair<string, IEnumerable<string>>>? data)
    {
        if (data is null) return null;
        var o = new JsonObject();
        foreach (var (k, v) in data) o[k] = new JsonArray(v.Select(n => (JsonNode?)n).ToArray());
        return UserData(o);
    }

    /// <summary>Server data first, then the browser's names not already listed.</summary>
    public static Dictionary<string, List<string>>? MergeUserData(Dictionary<string, List<string>>? server, Dictionary<string, List<string>>? browser)
    {
        if (server is null) return browser;
        if (browser is null) return server;
        var output = server.ToDictionary(kv => kv.Key, kv => kv.Value.ToList());
        foreach (var (k, v) in browser) output[k] = (output.TryGetValue(k, out var had) ? had : new List<string>()).Concat(v).Distinct().ToList();
        return output;
    }

    public static TourNextRequest TourNext(JsonNode? body)
    {
        if (body is not JsonObject b) throw new KlavozHttpException(400, "The body must be a JSON object.");
        var goal = Js.Trim(Str(b["goal"], 4000));
        if (goal.Length == 0) throw new KlavozHttpException(400, "goal is required.");
        if (b["screen"] is not JsonObject s) throw new KlavozHttpException(400, "screen is required.");
        var elements = (s["elements"] as JsonArray ?? new JsonArray()).Take(500).OfType<JsonObject>().Select(e => new ScreenElement
        {
            Id = Str(e["id"], 20),
            Role = Str(e["role"], 40),
            Label = Str(e["label"], 300),
            Tour = Js.Str(e["tour"]) is { } t ? Js.Slice(t, 120) : null
        }).Where(e => e.Id.Length > 0).ToList();
        var allSteps = (b["steps"] as JsonArray ?? new JsonArray()).ToList();
        var steps = allSteps.Skip(Math.Max(0, allSteps.Count - 50)).OfType<JsonObject>().Select(h => new StepHistory
        {
            Target = Js.Str(h["target"]) is { } t ? Js.Slice(t, 120) : null,
            Text = Str(h["text"], 600),
            Outcome = Js.Str(h["outcome"]) is { } o && Outcomes.Contains(o) ? o : null
        }).ToList();
        var request = new TourNextRequest
        {
            TourId = Str(b["tourId"], 100),
            Goal = goal,
            Mode = Mode(b["mode"]),
            Screen = new Screen
            {
                Route = Str(s["route"], 1000),
                Title = Str(s["title"], 300),
                State = Str(s["state"], 4000),
                Unmet = (s["unmet"] as JsonArray ?? new JsonArray()).Select(Js.Str).OfType<string>().Take(20).Select(u => Js.Slice(u, 300)).ToList(),
                Elements = elements
            },
            Steps = steps,
            UserData = UserData(b["userData"])
        };
        if (Js.Str(b["model"]) is { Length: > 0 } model) request.Model = Js.Slice(model, 200);
        if (Js.IsFinite(b["screenMs"], out var screenMs)) request.ScreenMs = Math.Max(0, screenMs);
        if (Js.Str(b["locale"]) is { Length: > 0 } locale) request.Locale = Js.Slice(locale, 20);
        if (Js.Str(b["hint"]) is { } hint && Js.Trim(hint).Length > 0) request.Hint = Js.Slice(hint, 1000);
        if (Js.Str(b["version"]) is { } version && Js.Trim(version).Length > 0) request.Version = Js.Slice(Js.Trim(version), 100);
        return request;
    }

    public static TourFinishRequest TourFinish(JsonNode? body)
    {
        if (body is not JsonObject b) throw new KlavozHttpException(400, "The body must be a JSON object.");
        var outcome = Js.Str(b["outcome"]);
        if (outcome is null || !EndOutcomes.Contains(outcome)) throw new KlavozHttpException(400, $"outcome must be one of {string.Join(", ", EndOutcomes)}.");
        return new TourFinishRequest
        {
            TourId = Str(b["tourId"], 100),
            Mode = Mode(b["mode"]),
            Outcome = outcome,
            GoalReached = Js.IsTrue(b["goalReached"]),
            Steps = Js.IsFinite(b["steps"], out var n) ? Math.Max(0, Math.Floor(n)) : 0
        };
    }

    public static ChatRequest Chat(JsonNode? body)
    {
        if (body is not JsonObject b) throw new KlavozHttpException(400, "The body must be a JSON object.");
        if (b["messages"] is not JsonArray list) throw new KlavozHttpException(400, "messages is required.");
        var messages = list.OfType<JsonObject>()
            .Where(m => Js.Str(m["role"]) is "user" or "assistant" && Js.Str(m["content"]) is { } c && Js.Trim(c).Length > 0)
            .Select(m => new ChatMessage(Js.Str(m["role"])!, Js.Slice(Js.Str(m["content"])!, MaxMessageChars)))
            .ToList();
        messages = messages.Skip(Math.Max(0, messages.Count - MaxChatMessages)).ToList();
        // Model APIs want the conversation to open with the user.
        var first = messages.FindIndex(m => m.Role == "user");
        messages = first < 0 ? new List<ChatMessage>() : messages.Skip(first).ToList();
        if (messages.Count == 0) throw new KlavozHttpException(400, "messages needs at least one user message.");

        var request = new ChatRequest { Messages = messages };
        if (b["settings"] is JsonObject s)
        {
            request.Settings = new ChatSettings();
            if (Js.Str(s["model"]) is { Length: > 0 } model) request.Settings.Model = Js.Slice(model, 200);
            if (Js.IsFinite(s["temperature"], out var t)) request.Settings.Temperature = Math.Min(1, Math.Max(0, t));
            if (Js.IsFinite(s["maxTokens"], out var max)) request.Settings.MaxTokens = (int)Math.Min(4096, Math.Max(1, Math.Floor(max)));
        }
        if (Js.IsBool(b["allowTours"], out var allow)) request.AllowTours = allow;
        if (b["page"] is JsonObject page) request.Page = (Str(page["route"], 1000), Str(page["title"], 300));
        request.UserData = UserData(b["userData"]);
        if (Js.Str(b["locale"]) is { Length: > 0 } locale) request.Locale = Js.Slice(locale, 20);
        return request;
    }
}
