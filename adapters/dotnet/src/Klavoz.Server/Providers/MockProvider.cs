using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Klavoz.Server.Providers;

/// <summary>
/// A deterministic model without network (mock/mock), so demos and tests run without a key. Port of
/// packages/server/src/providers/mock.ts: tour steps are picked by simple word matching; the chat answers how-to
/// questions with show_me.
/// </summary>
public sealed class MockProvider : IKlavozProvider
{
    private const string W = Js.WsClass;
    private const RegexOptions I = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    private static readonly Regex Close = new($"{Js.B}(cancel|close|dismiss|iptal|kapat|vazge[çc]){Js.B}|^[{W}]*[x×✕][{W}]*\\z", I);
    private static readonly Regex Save = new($"{Js.B}(save|submit|publish|kaydet|g[öo]nder|yay[ıi]nla){Js.B}", I);
    private static readonly Regex HowTo = new($"{Js.B}(how|where|show){Js.B}|nas[ıi]l|nerede|g[öo]ster", I);
    private static readonly Regex TurkishChars = new("[çğıöşüÇĞİÖŞÜ]", RegexOptions.CultureInvariant);
    private static readonly Regex Nasil = new("nas[ıi]l", I);
    private static readonly Regex Button = new("^(button|menuitem|tab|link)", I);
    private static readonly Regex Field = new("^(input|textarea)", I);
    private static readonly Regex Empty = new($"\\(empty{Js.B}", I);
    private static readonly Regex FilledOrChecked = new("\\((filled|checked)\\)", I);
    private static readonly Regex DoneState = new($"{Js.B}(saved|created|kaydedildi|oluşturuldu){Js.B}", I);
    private static readonly Regex Segment = new($"[,;.]|{Js.B}then{Js.B}|{Js.B}sonra{Js.B}", I);
    private static readonly Regex CleanMarks = new("\\((empty|filled)[^)]*\\)", I);
    private static readonly Regex SplitWords = new($"[{W}-]+", RegexOptions.CultureInvariant);
    private static readonly Regex Blocking = new("blocking", I);

    public string Name => "mock";

    public static bool LooksTurkish(string text) => TurkishChars.IsMatch(text) || Nasil.IsMatch(text);

    /// <summary>Lowercase words of 3+ letters, stemmed to their first 4 letters.</summary>
    public static List<string> Stems(string text)
    {
        var lowered = Js.Lower(text.Replace("İ", "i"));
        var sb = new StringBuilder(lowered.Length);
        foreach (var rune in lowered.EnumerateRunes())
        {
            var c = Rune.GetUnicodeCategory(rune);
            var keep = c is UnicodeCategory.UppercaseLetter or UnicodeCategory.LowercaseLetter or UnicodeCategory.TitlecaseLetter or UnicodeCategory.ModifierLetter
                or UnicodeCategory.OtherLetter or UnicodeCategory.DecimalDigitNumber or UnicodeCategory.LetterNumber or UnicodeCategory.OtherNumber
                || (rune.IsBmp && (Js.IsWs((char)rune.Value) || rune.Value == '-'));
            sb.Append(keep ? rune.ToString() : " ");
        }
        return SplitWords.Split(sb.ToString()).Where(w => w.Length >= 3).Select(w => Js.Slice(w, 4)).ToList();
    }

    private static string Clean(string label) => Js.Trim(Js.Collapse(CleanMarks.Replace(label, "")));

    private static bool IsButton(ScreenElement e) => Button.IsMatch(e.Role);

    private static List<string> DoneMarkers(string? doneWhen)
    {
        if (string.IsNullOrEmpty(doneWhen) || Js.Trim(doneWhen).Length == 0) return new List<string>();
        var tokens = Regex.Split(Js.Lower(doneWhen), $"[{W},;:\"'`]+").Where(t => t.Length > 0).ToList();
        var marked = tokens.Where(t => t.Contains('-') || t.Contains('_')).ToList();
        if (marked.Count > 0) return marked;
        var last = tokens.Count > 0 ? Regex.Replace(tokens[^1], "[.!]\\z", "") : "";
        return last.Length >= 4 ? new List<string> { last } : new List<string>();
    }

    /// <summary>A step: { target, text, waitFor, done }.</summary>
    public sealed record MockStep(string? Target, string Text, string WaitFor, bool Done)
    {
        public JsonObject ToJson() => new() { ["target"] = Target, ["text"] = Text, ["waitFor"] = WaitFor, ["done"] = Done };
    }

    /// <summary>Picks the next step from the screen the way a careful but simple model would.</summary>
    public static MockStep Step(TourNextRequest request, AppKnowledge? knowledge)
    {
        var screen = request.Screen;
        var elements = screen.Elements.Where(e => !string.IsNullOrEmpty(e.Id)).ToList();
        var turkish = Js.Lower(request.Locale ?? "").StartsWith("tr", StringComparison.Ordinal) || LooksTurkish(request.Goal);
        MockStep Click(ScreenElement e) => new(e.Id, turkish ? $"{Clean(e.Label)} öğesine tıkla." : $"Click {Clean(e.Label)}.", e.Role.StartsWith("link", StringComparison.Ordinal) ? "route" : "click", false);
        var state = screen.State ?? "";

        // A blocking dialog comes first: answer it, keeping the user's work.
        if (Blocking.IsMatch(state))
        {
            var pick = elements.FirstOrDefault(e => IsButton(e) && !Close.IsMatch(e.Label)) ?? elements.FirstOrDefault(IsButton) ?? elements.FirstOrDefault();
            if (pick is not null) return Click(pick);
        }

        var unmet = screen.Unmet.Where(u => !string.IsNullOrEmpty(u) && Js.Trim(u).Length > 0).ToList();
        if (unmet.Count > 0)
        {
            var empty = elements.FirstOrDefault(e => Field.IsMatch(e.Role) && Empty.IsMatch(e.Label));
            if (empty is not null)
            {
                var label = Clean(empty.Label);
                return new MockStep(empty.Id, turkish ? $"{label} alanını doldur." : $"Fill in {label}.", "input", false);
            }
        }

        var hints = Protocol.MatchGoals(request.Goal, knowledge?.Goals);
        var markers = hints.SelectMany(h => DoneMarkers(h.DoneWhen)).ToList();
        var lowState = Js.Lower(state);
        if (markers.Any(m => lowState.Contains(m, StringComparison.Ordinal)) || DoneState.IsMatch(state))
        {
            return new MockStep(null, turkish ? "Tamam, hedefe ulaştın." : "Done, you reached your goal.", "none", true);
        }

        var words = Stems($"{request.Goal} {string.Join(" ", hints.Select(h => h.Hint))}").ToHashSet();
        var used = request.Steps.Where(s => s.Outcome == "done").ToList();
        bool WasUsed(ScreenElement e)
        {
            // Ids are only valid for one read, so a used element is known by its tour name or label.
            var label = Clean(e.Label);
            return used.Any(s => (!string.IsNullOrEmpty(s.Target) && (s.Target == e.Tour || s.Target == e.Label)) || (label.Length >= 3 && s.Text.Contains(label, StringComparison.Ordinal)));
        }

        var route = string.Join(" ", Stems(screen.Route ?? ""));
        bool IsHere(ScreenElement e)
        {
            // A navigation link to the page the user is already on is not a step.
            if (!e.Role.StartsWith("link", StringComparison.Ordinal)) return false;
            var label = Stems(Clean(e.Label));
            return label.Count > 0 && label.All(w => route.Contains(w, StringComparison.Ordinal));
        }

        // A hint is a path ("Deals in the sidebar, then New deal..."): its earliest part that the screen can do comes first.
        foreach (var segment in hints.SelectMany(h => Segment.Split(h.Hint)))
        {
            var part = Stems(segment).ToHashSet();
            if (part.Count == 0) continue;
            ScreenElement? pick = null;
            var pickScore = 0;
            foreach (var e in elements)
            {
                if (WasUsed(e) || IsHere(e) || FilledOrChecked.IsMatch(e.Label)) continue;
                if (unmet.Count > 0 && Save.IsMatch(e.Label)) continue;
                var overlap = Stems($"{e.Label} {e.Tour ?? ""}").Count(w => part.Contains(w));
                if (overlap > pickScore) { pick = e; pickScore = overlap; }
            }
            if (pick is not null) return Click(pick);
        }

        ScreenElement? best = null;
        double bestScore = 0;
        foreach (var e in elements)
        {
            if (WasUsed(e)) continue;
            if (unmet.Count > 0 && Save.IsMatch(e.Label)) continue;
            var overlap = Stems($"{e.Label} {e.Tour ?? ""}").Count(w => words.Contains(w));
            if (overlap == 0) continue;
            var score = overlap + (IsButton(e) || e.Role.StartsWith("link", StringComparison.Ordinal) ? 0.5 : 0);
            if (score > bestScore) { best = e; bestScore = score; }
        }
        if (best is not null) return Click(best);

        return new MockStep(null,
            turkish ? "Bu ekranda hedefine götüren bir şey göremiyorum; menüden ilgili sayfayı aç." : "Nothing on this screen leads there; open the right page from the menu.",
            "none", false);
    }

    private static int Tokens(string? text) => (int)Math.Ceiling((text ?? "").Length / 4.0);

    public Task<Completion> CompleteAsync(CompleteRequest request, CancellationToken cancellationToken = default)
    {
        var text = request.Tour is not null ? Js.Stringify(Step(request.Tour, request.Knowledge).ToJson()) : "This is the mock model. Configure a provider for real answers.";
        return Task.FromResult(new Completion(text, Tokens(request.System) + Tokens(request.Prompt), Tokens(text), "mock"));
    }

    public async IAsyncEnumerable<StreamChunk> StreamAsync(StreamRequest request, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await Task.Yield();
        var last = request.Messages.LastOrDefault(m => m.Role == "user")?.Content ?? "";
        var turkish = LooksTurkish(last);
        var howTo = HowTo.IsMatch(last);
        var canTour = request.Tools.Any(t => t.Name == "show_me");
        string sentence;
        if (howTo && canTour) sentence = turkish ? "Ekranında adım adım göstereyim." : "Let me show you on your screen.";
        else
        {
            var echo = Js.Slice(Js.Trim(last), 200);
            sentence = turkish ? $"Mock model: \"{echo}\" dedin. Gerçek cevaplar için bir sağlayıcı ayarla." : $"Mock model: you said \"{echo}\". Configure a provider for real answers.";
        }
        var output = new StringBuilder();
        foreach (var word in Regex.Split(sentence, "(?<= )"))
        {
            if (word.Length == 0) continue;
            output.Append(word);
            yield return StreamChunk.Delta(word);
        }
        if (howTo && canTour) yield return StreamChunk.Tool("show_me", new JsonObject { ["goal"] = Js.Slice(Js.Trim(last), 300) });
        yield return StreamChunk.Usage(Tokens(request.System) + request.Messages.Sum(m => Tokens(m.Content)), Tokens(output.ToString()));
    }
}
