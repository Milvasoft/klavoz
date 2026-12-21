using System.Text.Json.Nodes;
using Xunit;

namespace Klavoz.Server.Tests;

/// <summary>The ported prompt functions give exactly what @klavoz/protocol gives.</summary>
public class ProtocolGoldenTests
{
    public static IEnumerable<object[]> TourCases => Golden.Cases("protocol", "tour");
    public static IEnumerable<object[]> ChatCases => Golden.Cases("protocol", "chat");
    public static IEnumerable<object[]> ParseCases => Golden.Cases("protocol", "parse");

    private static AppKnowledge? Knowledge(JsonNode? node) => node is null ? null : AppKnowledge.FromJson(node);

    [Theory]
    [MemberData(nameof(TourCases))]
    public void TourPrompt(int index, string name)
    {
        _ = name;
        var c = Golden.Case("protocol", "tour", index);
        var request = Validate.TourNext(c["request"]);
        var knowledge = Knowledge(c["knowledge"]);
        int? max = Js.TryNumber(c["maxPlaces"], out var m) ? m < 0 ? int.MaxValue : (int)m : null;
        Assert.Equal(Js.Str(c["system"]), Protocol.TourInstructions(knowledge, request.Goal, max));
        Assert.Equal(Js.Str(c["prompt"]), Protocol.TourInput(request, knowledge));
    }

    [Theory]
    [MemberData(nameof(ChatCases))]
    public void ChatPrompt(int index, string name)
    {
        _ = name;
        var c = Golden.Case("protocol", "chat", index);
        Assert.Equal(Js.Str(c["system"]), Protocol.ChatInstructions(Knowledge(c["knowledge"]), Js.IsTrue(c["allowTours"]), Js.Str(c["question"]) ?? ""));
    }

    [Theory]
    [MemberData(nameof(ParseCases))]
    public void ParseStep(int index, string name)
    {
        _ = name;
        var c = Golden.Case("protocol", "parse", index);
        var ids = c["ids"]!.AsArray().Select(Js.Str).OfType<string>().ToHashSet();
        var step = Protocol.ParseStep(Js.Str(c["answer"]), ids);
        JsonNode? actual = step is null ? null : new JsonObject
        {
            ["target"] = step.Target, ["text"] = step.Text, ["waitFor"] = step.WaitFor, ["done"] = step.Done, ["inventedTarget"] = step.InventedTarget
        };
        Golden.Equal(c["result"], actual);
    }
}
