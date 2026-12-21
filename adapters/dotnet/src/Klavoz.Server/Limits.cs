using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Klavoz.Server;

/// <summary>
/// Limits on the requests that call a model (tour steps and chat messages). A public key is visible in the browser, so
/// anyone can copy it: these limits bound what a copied key can spend. 0 turns one off.
/// </summary>
public sealed class KlavozLimits
{
    /// <summary>Model requests a minute from one client (IP address). Default 300, so an office behind one address fits.</summary>
    public int PerMinute { get; set; } = 300;

    /// <summary>Model requests a day from one client. Default 5000.</summary>
    public int PerDay { get; set; } = 5000;

    /// <summary>Model requests a day with one public key (or all of them, without keys), whoever sends them. Default 10000.</summary>
    public int PerKeyPerDay { get; set; } = 10_000;
}

/// <summary>Which limit stopped a request, and for how many seconds.</summary>
public sealed record LimitHit(int RetryAfter, string Scope);

/// <summary>Port of the in-memory RateLimiter of packages/server/src/limits.ts: counters per process.</summary>
public sealed class RateLimiter
{
    private const double Minute = 60_000;
    private const double Day = 86_400_000;
    private readonly Dictionary<string, (double Count, double ResetAt)> _counters = new();
    private readonly KlavozLimits _limits;
    private readonly Func<double> _now;
    private readonly int _max;

    public RateLimiter(KlavozLimits? limits = null, Func<double>? now = null, int maxCounters = 100_000)
    {
        _limits = limits ?? new KlavozLimits();
        // A typo must not silently turn the limit off.
        if (_limits.PerMinute < 0 || _limits.PerDay < 0 || _limits.PerKeyPerDay < 0) throw new ArgumentException("Klavoz: limits must be 0 or more.");
        _now = now ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        _max = maxCounters;
    }

    private IEnumerable<(string Id, int Limit, double Window, string Scope)> Checks(string key, string? ip)
    {
        // This machine itself is a developer or a proxy in front, never one client.
        var client = !string.IsNullOrEmpty(ip) && !IsLoopback(ip) ? ClientOf(ip) : null;
        var checks = new List<(string, int, double, string)>();
        // Without an address every user would share one counter, so only the key's total applies.
        if (client is not null)
        {
            checks.Add(($"m|{client}", _limits.PerMinute, Minute, "minute"));
            checks.Add(($"d|{client}", _limits.PerDay, Day, "day"));
        }
        checks.Add(($"k|{key}", _limits.PerKeyPerDay, Day, "key"));
        return checks.Where(c => c.Item2 > 0);
    }

    /// <summary>Counts a request, or says which limit stops it. A stopped request uses up none of the limits.</summary>
    public LimitHit? Take(string key, string? ip)
    {
        lock (_counters)
        {
            var now = _now();
            var active = Checks(key, ip).ToList();
            foreach (var c in active)
            {
                if (_counters.TryGetValue(c.Id, out var counter) && counter.ResetAt > now && counter.Count >= c.Limit)
                {
                    return new LimitHit(Math.Max(1, (int)Math.Ceiling((counter.ResetAt - now) / 1000)), c.Scope);
                }
            }
            foreach (var c in active)
            {
                if (_counters.TryGetValue(c.Id, out var counter) && counter.ResetAt > now) _counters[c.Id] = (counter.Count + 1, counter.ResetAt);
                else
                {
                    _counters.Remove(c.Id);
                    MakeRoom(now);
                    _counters[c.Id] = (1, now + c.Window);
                }
            }
            return null;
        }
    }

    private void MakeRoom(double now)
    {
        if (_counters.Count < _max) return;
        foreach (var id in _counters.Where(kv => kv.Value.ResetAt <= now).Select(kv => kv.Key).ToList()) _counters.Remove(id);
        // A key's total is never dropped: losing it would lift the limit that matters most.
        foreach (var id in _counters.Keys.ToList())
        {
            if (_counters.Count < _max) break;
            if (!id.StartsWith("k|", StringComparison.Ordinal)) _counters.Remove(id);
        }
    }

    private static readonly Regex Loopback = new("^(::ffff:)?127\\.|^\\[?::1\\]?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static bool IsLoopback(string ip) => Loopback.IsMatch(Js.Trim(ip));

    /// <summary>An IPv6 user usually owns a whole /64, so those addresses count as one client.</summary>
    public static string ClientOf(string ip)
    {
        var address = Regex.Replace(Regex.Replace(Js.Trim(ip).ToLowerInvariant(), "^\\[|\\]$", ""), "%.*$", "");
        var mapped = Regex.Match(address, "^::ffff:(\\d+\\.\\d+\\.\\d+\\.\\d+)$");
        if (mapped.Success) return mapped.Groups[1].Value;
        if (!address.Contains(':')) return address;
        var at = address.IndexOf("::", StringComparison.Ordinal);
        var head = at < 0 ? address : address[..at];
        var tail = at < 0 ? "" : address[(at + 2)..];
        var left = head.Length > 0 ? head.Split(':').ToList() : new List<string>();
        var right = tail.Length > 0 ? tail.Split(':').ToList() : new List<string>();
        var groups = at >= 0 ? left.Concat(Enumerable.Repeat("0", Math.Max(0, 8 - left.Count - right.Count))).Concat(right).ToList() : left;
        return string.Join(":", groups.Take(4).Select(g => Regex.Replace(g, "^0+(?=.)", ""))) + "::/64";
    }

    /// <summary>The client's address behind hops trusted proxies, read from the right of X-Forwarded-For.</summary>
    public static string? ForwardedIp(string? header, int hops)
    {
        var parts = (header ?? "").Split(',').Select(p => Js.Trim(p)).Where(p => p.Length > 0).ToList();
        return hops > 0 && hops <= parts.Count ? parts[parts.Count - hops] : null;
    }
}

/// <summary>Tour measurements per screen-reading mode, in memory (port of stats.ts without the file and Redis).</summary>
public sealed class TourStatsStore
{
    private static readonly string[] Modes = { "tagged", "untagged" };
    private const int MaxOpenTours = 50_000;

    private sealed class Counters
    {
        public double Started, Finished, GoalReached, Steps, InvalidTargets, Failures, ModelMs, ScreenMs, InputTokens, OutputTokens, Cost;
    }

    private readonly Dictionary<string, Counters> _counters = Modes.ToDictionary(m => m, _ => new Counters());
    private readonly HashSet<string> _open = new();

    /// <summary>Counts a tour as started the first time its id is seen.</summary>
    public void Start(string tourId, string mode)
    {
        lock (_counters)
        {
            if (string.IsNullOrEmpty(tourId) || _open.Contains(tourId)) return;
            if (_open.Count >= MaxOpenTours) _open.Clear();
            _open.Add(tourId);
            _counters[mode].Started++;
        }
    }

    public void Step(string mode, double modelMs, double screenMs, double? inputTokens, double? outputTokens, double? cost, bool failed, bool invented)
    {
        lock (_counters)
        {
            var c = _counters[mode];
            c.Steps++;
            c.ModelMs += modelMs;
            c.ScreenMs += Math.Min(Math.Max(screenMs, 0), 60_000);
            c.InputTokens += inputTokens ?? 0;
            c.OutputTokens += outputTokens ?? 0;
            c.Cost += cost ?? 0;
            if (failed) c.Failures++;
            else if (invented) c.InvalidTargets++;
        }
    }

    /// <summary>A step call that failed before the model answered.</summary>
    public void Failure(string mode)
    {
        lock (_counters) _counters[mode].Failures++;
    }

    public void Finish(string tourId, string mode, bool goalReached)
    {
        lock (_counters)
        {
            var c = _counters[mode];
            c.Finished++;
            if (goalReached) c.GoalReached++;
            _open.Remove(tourId);
        }
    }

    private static double Round(double v, int digits)
    {
        var scale = Math.Pow(10, digits);
        return Math.Floor(v * scale + 0.5) / scale;
    }

    /// <summary>What GET /v1/tour/stats answers.</summary>
    public JsonArray Snapshot()
    {
        lock (_counters)
        {
            return new JsonArray(Modes.Select(mode =>
            {
                var c = _counters[mode];
                return (JsonNode?)new JsonObject
                {
                    ["mode"] = mode,
                    ["started"] = c.Started,
                    ["finished"] = c.Finished,
                    ["goalReached"] = c.GoalReached,
                    ["completionRate"] = c.Started == 0 ? 0 : Round(c.GoalReached / c.Started, 3),
                    ["steps"] = c.Steps,
                    // Replay is not ported: no step is ever shown again without the model.
                    ["replayed"] = 0,
                    ["invalidTargets"] = c.InvalidTargets,
                    ["failures"] = c.Failures,
                    ["averageModelMs"] = c.Steps == 0 ? 0 : Round(c.ModelMs / c.Steps, 0),
                    ["averageScreenMs"] = c.Steps == 0 ? 0 : Round(c.ScreenMs / c.Steps, 1),
                    ["inputTokens"] = c.InputTokens,
                    ["outputTokens"] = c.OutputTokens,
                    ["cost"] = Round(c.Cost, 6)
                };
            }).ToArray());
        }
    }
}
