using System.Text.Json.Nodes;

namespace Klavoz.Server;

/// <summary>What the server is told about the app, once: the same JSON as the Node server's config.</summary>
public sealed class AppKnowledge
{
    public AppInfo? App { get; set; }

    /// <summary>Goals the app knows how to reach; they help the model, never a script.</summary>
    public List<GoalHint>? Goals { get; set; }

    /// <summary>The app's map (the content of klavoz.map.json): what is on other pages, in tabs and menus.</summary>
    public List<AppPlace>? Places { get; set; }

    /// <summary>Reads { "app": {...}, "goals": [...], "places": [...] } (a "places" list or { "places": [...] } for the map).</summary>
    public static AppKnowledge FromJson(JsonNode? json)
    {
        var o = json as JsonObject ?? new JsonObject();
        var knowledge = new AppKnowledge();
        if (o["app"] is JsonObject app) knowledge.App = new AppInfo { Name = Js.Str(app["name"]) ?? "", Description = Js.Str(app["description"]) ?? "" };
        if (o["goals"] is JsonArray goals)
        {
            knowledge.Goals = goals.OfType<JsonObject>().Select(g => new GoalHint
            {
                Id = Js.Str(g["id"]) ?? "",
                Match = (g["match"] as JsonArray)?.Select(Js.Str).OfType<string>().ToList(),
                Hint = Js.Str(g["hint"]) ?? "",
                DoneWhen = Js.Str(g["doneWhen"])
            }).ToList();
        }
        var places = o["places"] is JsonObject map ? map["places"] : o["places"];
        if (places is JsonArray list) knowledge.Places = PlacesFromJson(list);
        return knowledge;
    }

    /// <summary>Reads a JSON file such as klavoz.config.json; a "places" entry that is a path is read from next to it.</summary>
    public static AppKnowledge Load(string path)
    {
        var json = Js.ParseJson(File.ReadAllText(path)) as JsonObject ?? new JsonObject();
        if (Js.Str(json["places"]) is { } mapPath)
        {
            var full = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path)) ?? ".", mapPath);
            json["places"] = Js.ParseJson(File.ReadAllText(full));
        }
        return FromJson(json);
    }

    internal static List<AppPlace> PlacesFromJson(JsonArray list) => list.OfType<JsonObject>().Select(p => new AppPlace
    {
        Tour = Js.Str(p["tour"]) ?? "",
        Label = Js.Str(p["label"]) ?? "",
        Route = Js.Str(p["route"]),
        Open = (p["open"] as JsonArray)?.Select(Js.Str).OfType<string>().ToList(),
        Does = Js.Str(p["does"]),
        Needs = Js.Str(p["needs"])
    }).ToList();
}

public sealed class AppInfo
{
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
}

/// <summary>A goal the app knows how to reach.</summary>
public sealed class GoalHint
{
    public string Id { get; set; } = "";

    /// <summary>Words that select this hint when they appear in the goal.</summary>
    public List<string>? Match { get; set; }

    /// <summary>How to get there, in a sentence or two.</summary>
    public string Hint { get; set; } = "";

    /// <summary>When the goal counts as reached, such as "the state says contact-saved".</summary>
    public string? DoneWhen { get; set; }
}

/// <summary>Something the user can go to or use, also when it is not on the screen they are on.</summary>
public sealed class AppPlace
{
    /// <summary>The control's data-tour.</summary>
    public string Tour { get; set; } = "";
    public string Label { get; set; } = "";

    /// <summary>The page it is on, such as /settings. Null for what is on every page.</summary>
    public string? Route { get; set; }

    /// <summary>The tags to use, in order, until it shows: menu items, tabs, buttons that open its dialog.</summary>
    public List<string>? Open { get; set; }
    public string? Does { get; set; }
    public string? Needs { get; set; }
}

/// <summary>A model the server offers.</summary>
public sealed class ModelOption
{
    /// <summary>provider/model, such as anthropic/claude-haiku-5-5.</summary>
    public string Id { get; set; } = "";
    public string? Label { get; set; }

    /// <summary>USD per million tokens; no price, no cost.</summary>
    public ModelPrice? Price { get; set; }

    /// <summary>false: the model has no temperature setting, so the chat does not show one.</summary>
    public bool? Temperature { get; set; }

    internal string Provider { get; set; } = "";

    internal JsonObject ToJson()
    {
        var o = new JsonObject { ["id"] = Id, ["label"] = Label, ["provider"] = Provider };
        if (Temperature == false) o["temperature"] = false;
        if (Price is not null) o["price"] = new JsonObject { ["input"] = Price.Input, ["output"] = Price.Output };
        return o;
    }
}

public sealed record ModelPrice(double Input, double Output);

public sealed class ScreenElement
{
    public string Id { get; set; } = "";
    public string Role { get; set; } = "";
    public string Label { get; set; } = "";
    public string? Tour { get; set; }
}

public sealed class Screen
{
    public string Route { get; set; } = "";
    public string Title { get; set; } = "";
    public string State { get; set; } = "";
    public List<string> Unmet { get; set; } = new();
    public List<ScreenElement> Elements { get; set; } = new();
}

public sealed class StepHistory
{
    public string? Target { get; set; }
    public string Text { get; set; } = "";
    public string? Outcome { get; set; }
}

/// <summary>POST /v1/tour/next, as the request checks leave it.</summary>
public sealed class TourNextRequest
{
    public string TourId { get; set; } = "";
    public string Goal { get; set; } = "";
    public string Mode { get; set; } = "untagged";
    public Screen Screen { get; set; } = new();
    public List<StepHistory> Steps { get; set; } = new();

    /// <summary>Names from the user's own data, keyed by kind, in order.</summary>
    public Dictionary<string, List<string>>? UserData { get; set; }
    public string? Model { get; set; }
    public double? ScreenMs { get; set; }
    public string? Locale { get; set; }
    public string? Hint { get; set; }
    public string? Version { get; set; }

    public TourNextRequest With(Dictionary<string, List<string>>? userData)
    {
        var copy = (TourNextRequest)MemberwiseClone();
        if (userData is not null) copy.UserData = userData;
        return copy;
    }

    /// <summary>The request as JSON, with the field order of the TypeScript server.</summary>
    public JsonObject ToJson()
    {
        var o = new JsonObject
        {
            ["tourId"] = TourId,
            ["goal"] = Goal,
            ["mode"] = Mode,
            ["screen"] = new JsonObject
            {
                ["route"] = Screen.Route,
                ["title"] = Screen.Title,
                ["state"] = Screen.State,
                ["unmet"] = new JsonArray(Screen.Unmet.Select(u => (JsonNode?)u).ToArray()),
                ["elements"] = new JsonArray(Screen.Elements.Select(e => (JsonNode?)new JsonObject { ["id"] = e.Id, ["role"] = e.Role, ["label"] = e.Label, ["tour"] = e.Tour }).ToArray())
            },
            ["steps"] = new JsonArray(Steps.Select(s => (JsonNode?)new JsonObject { ["target"] = s.Target, ["text"] = s.Text, ["outcome"] = s.Outcome }).ToArray())
        };
        if (UserData is not null) o["userData"] = UserDataJson(UserData);
        if (Model is not null) o["model"] = Model;
        if (ScreenMs is not null) o["screenMs"] = ScreenMs;
        if (Locale is not null) o["locale"] = Locale;
        if (Hint is not null) o["hint"] = Hint;
        if (Version is not null) o["version"] = Version;
        return o;
    }

    internal static JsonObject UserDataJson(Dictionary<string, List<string>> data)
    {
        var o = new JsonObject();
        foreach (var (k, v) in data) o[k] = new JsonArray(v.Select(n => (JsonNode?)n).ToArray());
        return o;
    }
}

/// <summary>POST /v1/tour/finish.</summary>
public sealed class TourFinishRequest
{
    public string TourId { get; set; } = "";
    public string Mode { get; set; } = "untagged";
    public string Outcome { get; set; } = "";
    public bool GoalReached { get; set; }
    public double Steps { get; set; }

    public JsonObject ToJson() => new() { ["tourId"] = TourId, ["mode"] = Mode, ["outcome"] = Outcome, ["goalReached"] = GoalReached, ["steps"] = Steps };
}

public sealed record ChatMessage(string Role, string Content);

public sealed class ChatSettings
{
    public string? Model { get; set; }
    public double? Temperature { get; set; }
    public int? MaxTokens { get; set; }
}

/// <summary>POST /v1/chat.</summary>
public sealed class ChatRequest
{
    public List<ChatMessage> Messages { get; set; } = new();
    public ChatSettings? Settings { get; set; }
    public bool? AllowTours { get; set; }
    public (string Route, string Title)? Page { get; set; }
    public Dictionary<string, List<string>>? UserData { get; set; }
    public string? Locale { get; set; }

    public JsonObject ToJson()
    {
        var o = new JsonObject { ["messages"] = new JsonArray(Messages.Select(m => (JsonNode?)new JsonObject { ["role"] = m.Role, ["content"] = m.Content }).ToArray()) };
        if (Settings is not null)
        {
            var s = new JsonObject();
            if (Settings.Model is not null) s["model"] = Settings.Model;
            if (Settings.Temperature is not null) s["temperature"] = Settings.Temperature;
            if (Settings.MaxTokens is not null) s["maxTokens"] = Settings.MaxTokens;
            o["settings"] = s;
        }
        if (AllowTours is not null) o["allowTours"] = AllowTours;
        if (Page is { } page) o["page"] = new JsonObject { ["route"] = page.Route, ["title"] = page.Title };
        if (UserData is not null) o["userData"] = TourNextRequest.UserDataJson(UserData);
        if (Locale is not null) o["locale"] = Locale;
        return o;
    }
}

/// <summary>A step read from the model's answer.</summary>
public sealed record ParsedStep(string? Target, string Text, string WaitFor, bool Done, bool InventedTarget);
