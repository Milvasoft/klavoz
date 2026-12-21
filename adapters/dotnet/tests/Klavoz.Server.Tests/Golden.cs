using System.Text.Json.Nodes;
using Xunit;

namespace Klavoz.Server.Tests;

/// <summary>The cases the TypeScript code wrote to adapters/shared/golden.</summary>
internal static class Golden
{
    private static readonly Dictionary<string, JsonObject> Files = new();

    public static JsonObject Load(string name)
    {
        lock (Files)
        {
            if (!Files.TryGetValue(name, out var file))
            {
                var path = Path.Combine(AppContext.BaseDirectory, "golden", $"{name}.json");
                file = Js.ParseJson(File.ReadAllText(path))!.AsObject();
                Files[name] = file;
            }
            return file;
        }
    }

    public static IEnumerable<object[]> Cases(string file, string list) =>
        Load(file)[list]!.AsArray().Select((c, i) => new object[] { i, Label(c) });

    public static JsonObject Case(string file, string list, int index) => Load(file)[list]!.AsArray()[index]!.AsObject();

    private static string Label(JsonNode? c) => c is JsonObject o && Js.Str(o["name"]) is { } name ? name : Js.Slice(Js.Stringify(c), 60);

    /// <summary>Same JSON: objects by keys, numbers by value.</summary>
    public static bool Same(JsonNode? a, JsonNode? b)
    {
        switch (a, b)
        {
            case (null, null): return true;
            case (JsonObject x, JsonObject y):
                return x.Count == y.Count && x.All(kv => y.ContainsKey(kv.Key) && Same(kv.Value, y[kv.Key]));
            case (JsonArray x, JsonArray y):
                return x.Count == y.Count && x.Zip(y).All(p => Same(p.First, p.Second));
            case (JsonValue, JsonValue):
                if (Js.TryNumber(a, out var m) && Js.TryNumber(b, out var n)) return m == n;
                return Js.Stringify(a) == Js.Stringify(b);
            default: return false;
        }
    }

    public static void Equal(JsonNode? expected, JsonNode? actual)
    {
        if (!Same(expected, actual)) Assert.Fail($"Expected:\n{Js.Stringify(expected)}\nActual:\n{Js.Stringify(actual)}");
    }
}
