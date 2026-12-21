using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Klavoz.Server;

/// <summary>
/// Port of @klavoz/protocol's prompt functions (prompt.ts, places.ts, tools.ts). The fixed text is embedded from
/// adapters/shared/prompts.json, which packages/protocol/scripts/export-prompts.ts writes; only the functions that put
/// it together are ported, and the tests check them byte for byte against the TypeScript output.
/// </summary>
public static class Protocol
{
    private static readonly JsonObject Prompts = LoadPrompts();

    public static readonly int MaxElements = Int(Prompts["limits"]!["maxElements"]);
    public static readonly int MaxHistory = Int(Prompts["limits"]!["maxHistory"]);
    public static readonly int MaxSteps = Int(Prompts["limits"]!["maxSteps"]);
    public static readonly int MaxPlaces = Int(Prompts["limits"]!["maxPlaces"]);
    public static readonly string TourMarker = Js.Str(Prompts["tour"]!["marker"])!;
    public static readonly string TourRules = Js.Str(Prompts["tour"]!["rules"])!;
    private static readonly JsonObject ChatText = Prompts["chat"]!.AsObject();

    /// <summary>The show_me tool: name, description and the JSON schema of its input.</summary>
    public static readonly string ShowMeName = Js.Str(Prompts["showMe"]!["name"])!;
    public static readonly string ShowMeDescription = Js.Str(Prompts["showMe"]!["description"])!;
    public static JsonObject ShowMeSchema => Prompts["showMe"]!["schema"]!.DeepClone().AsObject();

    private static JsonObject LoadPrompts()
    {
        using var stream = typeof(Protocol).Assembly.GetManifestResourceStream("Klavoz.Server.prompts.json")
            ?? throw new InvalidOperationException("Klavoz.Server.prompts.json is not embedded.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return Js.ParseJson(reader.ReadToEnd())!.AsObject();
    }

    private static int Int(JsonNode? node) => Js.TryNumber(node, out var d) ? (int)d : throw new InvalidOperationException("prompts.json: a limit is missing.");

    private static string Chat(string key) => Js.Str(ChatText[key])!;

    private static readonly Regex Slot = new("\\{([A-Za-z0-9_]+)\\}", RegexOptions.CultureInvariant);

    /// <summary>Fills {name} slots of a template in one pass.</summary>
    public static string FillText(string template, IReadOnlyDictionary<string, string?> values) =>
        Slot.Replace(template, m => values.TryGetValue(m.Groups[1].Value, out var v) ? v ?? "undefined" : m.Value);

    // ---- places.ts ----

    /// <summary>text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2)</summary>
    private static List<string> Words(string text)
    {
        var lower = Js.Lower(text);
        var words = new List<string>();
        var current = new StringBuilder();
        foreach (var rune in lower.EnumerateRunes())
        {
            var category = Rune.GetUnicodeCategory(rune);
            var keep = category is UnicodeCategory.UppercaseLetter or UnicodeCategory.LowercaseLetter or UnicodeCategory.TitlecaseLetter
                or UnicodeCategory.ModifierLetter or UnicodeCategory.OtherLetter or UnicodeCategory.DecimalDigitNumber
                or UnicodeCategory.LetterNumber or UnicodeCategory.OtherNumber;
            if (keep) current.Append(rune.ToString());
            else
            {
                words.Add(current.ToString());
                current.Clear();
            }
        }
        words.Add(current.ToString());
        return words.Where(w => w.Length > 2).ToList();
    }

    /// <summary>The places to tell the model about: a map that fits goes whole; from a bigger one, those that fit the goal.</summary>
    public static List<AppPlace> PlacesFor(List<AppPlace>? places, string goal = "", int? max = null)
    {
        var limit = max ?? MaxPlaces;
        if (places is null || places.Count <= limit) return places ?? new List<AppPlace>();
        var wanted = Words(goal);
        int Score(AppPlace p)
        {
            var own = Words($"{p.Label} {p.Does ?? ""} {p.Tour}");
            return wanted.Count(w => own.Any(o => o.StartsWith(w, StringComparison.Ordinal) || w.StartsWith(o, StringComparison.Ordinal)));
        }
        var best = places.Select((p, i) => (p, i, s: Score(p))).OrderByDescending(x => x.s).ThenBy(x => x.i).Take(limit).Select(x => x.p).ToList();
        var kept = best.Select(p => p.Tour).ToHashSet();
        var onTheWay = best.SelectMany(p => p.Open ?? new List<string>()).ToHashSet();
        return best.Concat(places.Where(p => onTheWay.Contains(p.Tour) && !kept.Contains(p.Tour))).ToList();
    }

    /// <summary>The map as the model reads it; empty without places.</summary>
    public static string PlacesText(AppKnowledge? knowledge, string goal = "", int? max = null)
    {
        var all = knowledge?.Places ?? new List<AppPlace>();
        var label = new Dictionary<string, string>();
        foreach (var p in all) label[p.Tour] = p.Label;
        var lines = PlacesFor(all, goal, max).Select(p =>
        {
            var parts = new List<string> { Js.Cut(p.Tour, 60), Js.Cut(p.Label, 80) };
            if (!string.IsNullOrEmpty(p.Route)) parts.Add($"page {Js.Cut(p.Route, 120)}");
            if (p.Open is { Count: > 0 })
            {
                parts.Add("open " + string.Join(" > ", p.Open.Take(6).Select(t =>
                {
                    var name = Js.Cut(label.TryGetValue(t, out var l) ? l : null, 40);
                    return $"{(name.Length > 0 ? name : t)} ({Js.Cut(t, 60)})";
                })));
            }
            if (!string.IsNullOrEmpty(p.Does)) parts.Add(Js.Cut(p.Does, 200));
            if (!string.IsNullOrEmpty(p.Needs)) parts.Add($"needs: {Js.Cut(p.Needs, 120)}");
            return string.Join(" | ", parts);
        }).ToList();
        return lines.Count > 0 ? $"<places>\n{string.Join("\n", lines)}\n</places>" : "";
    }

    // ---- prompt.ts ----

    private static string Attr(string? value, int length) => Js.Cut(value, length).Replace('"', '\'');

    /// <summary>System instructions of a tour step call. With max int.MaxValue they do not depend on the goal.</summary>
    public static string TourInstructions(AppKnowledge? knowledge, string goal = "", int? maxPlaces = null)
    {
        var about = knowledge?.App is { } app ? $"\n\n<app name=\"{Js.Cut(app.Name, 80)}\">\n{Js.Cut(app.Description, 4000)}\n</app>" : "";
        var places = PlacesText(knowledge, goal, maxPlaces);
        return $"{TourMarker}{about}{(places.Length > 0 ? "\n\n" + places : "")}\n\n{TourRules}";
    }

    /// <summary>The hints whose words appear in the goal (or every hint when none matches and there are few).</summary>
    public static List<GoalHint> MatchGoals(string goal, List<GoalHint>? goals)
    {
        goals ??= new List<GoalHint>();
        var text = Js.Lower(goal);
        var hits = goals.Where(g => (g.Match ?? new List<string>()).Any(w => text.Contains(Js.Lower(w), StringComparison.Ordinal))).ToList();
        if (hits.Count > 0) return hits.Take(3).ToList();
        return goals.Count <= 3 ? goals : new List<GoalHint>();
    }

    /// <summary>One element line of the prompt.</summary>
    public static string ElementLine(ScreenElement e)
    {
        var tour = !string.IsNullOrEmpty(e.Tour) ? $" | tour={Js.Cut(e.Tour, 60)}" : "";
        var role = Js.Cut(e.Role, 20);
        return $"{e.Id} | {(role.Length > 0 ? role : "element")} | {Js.Cut(e.Label, 80)}{tour}";
    }

    /// <summary>The user prompt of a tour step call.</summary>
    public static string TourInput(TourNextRequest request, AppKnowledge? knowledge)
    {
        var lines = new List<string>();
        var screen = request.Screen;
        lines.Add($"<goal>{Js.Cut(request.Goal, 300)}</goal>");
        if (!string.IsNullOrEmpty(request.Locale)) lines.Add($"<locale>{Js.Cut(request.Locale, 10)}</locale>");

        var hints = MatchGoals(request.Goal, knowledge?.Goals);
        var own = Js.Cut(request.Hint, 400);
        if (hints.Count > 0 || own.Length > 0)
        {
            lines.Add("<hints>");
            if (own.Length > 0) lines.Add($"- {own}");
            foreach (var h in hints) lines.Add($"- {Js.Cut(h.Hint, 400)}{(!string.IsNullOrEmpty(h.DoneWhen) ? $" (reached when: {Js.Cut(h.DoneWhen, 160)})" : "")}");
            lines.Add("</hints>");
        }

        lines.Add($"<screen route=\"{Attr(screen.Route, 200)}\" title=\"{Attr(screen.Title, 120)}\">");
        if (!string.IsNullOrEmpty(screen.State) && Js.Trim(screen.State).Length > 0) lines.Add($"state: {Js.Cut(screen.State, 800)}");
        var seen = new HashSet<string>();
        foreach (var e in screen.Elements)
        {
            if (string.IsNullOrEmpty(e.Id) || e.Id.Length > 10 || seen.Contains(e.Id)) continue;
            seen.Add(e.Id);
            lines.Add(ElementLine(e));
            if (seen.Count >= MaxElements) break;
        }
        lines.Add("</screen>");

        lines.Add("<unmet>");
        foreach (var item in screen.Unmet.Where(u => !string.IsNullOrEmpty(u) && Js.Trim(u).Length > 0).Take(10)) lines.Add($"- {Js.Cut(item, 160)}");
        lines.Add("</unmet>");

        lines.Add("<steps>");
        var history = request.Steps.Skip(Math.Max(0, request.Steps.Count - MaxHistory)).ToList();
        for (var i = 0; i < history.Count; i++)
        {
            var s = history[i];
            var target = Js.Cut(s.Target ?? "", 60);
            lines.Add($"{i + 1}. {Js.Cut(s.Text, 200)} [target: {(target.Length > 0 ? target : "none")}; user: {s.Outcome ?? "unknown"}]");
        }
        lines.Add("</steps>");

        var data = (request.UserData ?? new Dictionary<string, List<string>>()).Where(kv => kv.Value.Count > 0).ToList();
        if (data.Count > 0)
        {
            lines.Add("<your-data>");
            foreach (var (kind, names) in data.Take(10)) lines.Add($"{Js.Cut(kind, 40)}: {string.Join(", ", names.Take(20).Select(n => Js.Cut(n, 60)))}");
            lines.Add("</your-data>");
        }
        return string.Join("\n", lines);
    }

    private const string W = Js.WsClass;
    private static readonly Regex Named = new($"\\{{[{W}]*\"target\"[{W}]*:", RegexOptions.CultureInvariant);
    private static readonly Regex Loose = new(
        $"\\{{[{W}]*\"target\"[{W}]*:[{W}]*(?:null|\"([^\"]*)\")[{W}]*,[{W}]*\"text\"[{W}]*:[{W}]*\"([\\s\\S]*)\"[{W}]*,[{W}]*\"waitFor\"[{W}]*:[{W}]*\"([A-Za-z0-9_]+)\"[{W}]*,[{W}]*\"done\"[{W}]*:[{W}]*(true|false)[{W}]*\\}}",
        RegexOptions.CultureInvariant);
    private static readonly Regex Pieces = new($"\"(?:target|waitFor|done)\"[{W}]*:", RegexOptions.CultureInvariant);
    private static readonly Regex Unescape = new("\\\\([\"\\\\/])", RegexOptions.CultureInvariant);

    /// <summary>The JSON object of an answer, also after a sentence with braces of its own or with bare quotes inside the text.</summary>
    private static JsonNode? ReadAnswer(string answer)
    {
        var end = answer.LastIndexOf('}');
        var matches = Named.Matches(answer);
        var named = matches.Count > 0 ? matches[^1].Index : -1;
        if (named > end) return null;
        foreach (var start in new[] { answer.IndexOf('{'), named })
        {
            if (start < 0 || end <= start) continue;
            if (Js.TryParseJson(answer.Substring(start, end - start + 1), out var value)) return value;
        }
        if (named > 0) answer = answer.Substring(named);
        var m = Loose.Match(answer);
        if (!m.Success) return null;
        return new JsonObject
        {
            ["target"] = m.Groups[1].Success ? m.Groups[1].Value : null,
            ["text"] = Unescape.Replace(m.Groups[2].Value.Replace("\\n", " "), "$1"),
            ["waitFor"] = m.Groups[3].Value,
            ["done"] = m.Groups[4].Value == "true"
        };
    }

    /// <summary>Reads the model's answer against the ids that were on the screen; null when it cannot be used.</summary>
    public static ParsedStep? ParseStep(string? answer, ISet<string> ids)
    {
        if (answer is null || Js.Trim(answer).Length == 0) return null;
        if (ReadAnswer(answer) is not JsonObject o) return null;
        var text = Js.Str(o["text"]) is { } t ? Js.Trim(t) : "";
        // Pieces of the JSON inside the text: the answer was cut in the wrong place.
        if (text.Length == 0 || Pieces.IsMatch(text)) return null;
        var target = Js.Str(o["target"]) is { } raw ? Js.Trim(raw) : null;
        if (target == "") target = null;
        var done = Js.IsTrue(o["done"]);
        // An id that was not on the screen points nowhere: the step is shown without a highlight.
        var invented = target is not null && !ids.Contains(target);
        if (invented || done) target = null;
        var w = Js.Str(o["waitFor"]) is { } wf ? Js.Lower(Js.Trim(wf)) : "";
        var waitFor = target is null ? "none" : w is "click" or "input" or "route" ? w : "click";
        return new ParsedStep(target, Js.Cut(text, 400), waitFor, done, invented);
    }

    // ---- tools.ts ----

    /// <summary>System prompt of the built-in chat.</summary>
    public static string ChatInstructions(AppKnowledge? knowledge, bool allowTours = true, string question = "")
    {
        var app = knowledge?.App;
        var name = app?.Name ?? Chat("unknownName");
        var about = app is not null
            ? FillText(Chat("about"), new Dictionary<string, string?> { ["name"] = app.Name, ["description"] = app.Description })
            : Chat("aboutUnknown");
        var map = PlacesText(knowledge, question);
        var places = map.Length > 0 ? FillText(Chat("places"), new Dictionary<string, string?> { ["places"] = map }) : "";
        var tours = allowTours ? Chat("tours") : "";
        return $"{about}{places}{tours}{FillText(Chat("scope"), new Dictionary<string, string?> { ["name"] = name })}{Chat("closing")}";
    }
}
