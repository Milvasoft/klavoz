using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;

namespace Klavoz.Server;

/// <summary>
/// JavaScript's string and JSON rules, so the prompts and answers come out byte for byte as the TypeScript server writes
/// them. .NET strings are UTF-16 like JavaScript's, so lengths and cuts match; whitespace, trim, lowercasing, word
/// boundaries and JSON need these helpers.
/// </summary>
public static class Js
{
    /// <summary>JavaScript's \s (and what trim() removes), as the body of a regex character class.</summary>
    public const string WsClass = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF";

    /// <summary>JavaScript's \b without the u flag: a boundary between [A-Za-z0-9_] and anything else.</summary>
    public const string B = "(?:(?<=[A-Za-z0-9_])(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])(?=[A-Za-z0-9_]))";

    public static bool IsWs(char c) => c is '\t' or '\n' or '\u000B' or '\f' or '\r' or ' ' or '\u00A0' or '\u1680'
        or (>= '\u2000' and <= '\u200A') or '\u2028' or '\u2029' or '\u202F' or '\u205F' or '\u3000' or '\uFEFF';

    public static string Trim(string s)
    {
        int a = 0, b = s.Length;
        while (a < b && IsWs(s[a])) a++;
        while (b > a && IsWs(s[b - 1])) b--;
        return a == 0 && b == s.Length ? s : s.Substring(a, b - a);
    }

    public static string TrimStart(string s)
    {
        var a = 0;
        while (a < s.Length && IsWs(s[a])) a++;
        return s.Substring(a);
    }

    /// <summary>value.replace(/\s+/g, ' ')</summary>
    public static string Collapse(string s)
    {
        var sb = new StringBuilder(s.Length);
        var inRun = false;
        foreach (var c in s)
        {
            if (IsWs(c))
            {
                if (!inRun) sb.Append(' ');
                inRun = true;
            }
            else
            {
                sb.Append(c);
                inRun = false;
            }
        }
        return sb.ToString();
    }

    /// <summary>The protocol's cut(): whitespace runs become one space, trimmed, at most length UTF-16 units.</summary>
    public static string Cut(string? value, int length)
    {
        var v = Trim(Collapse(value ?? ""));
        return v.Length > length ? v.Substring(0, length) : v;
    }

    /// <summary>s.slice(0, length)</summary>
    public static string Slice(string s, int length) => s.Length > length ? s.Substring(0, length) : s;

    /// <summary>toLowerCase(): Unicode's full lowercase mapping (İ becomes i and a dot, a final Σ becomes ς).</summary>
    public static string Lower(string s)
    {
        if (s.IndexOf('\u0130') < 0 && s.IndexOf('\u03A3') < 0) return s.ToLowerInvariant();
        var sb = new StringBuilder(s.Length + 4);
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            if (c == '\u0130') sb.Append("i\u0307");
            else if (c == '\u03A3')
            {
                var final = i > 0 && char.IsLetter(s[i - 1]) && !(i + 1 < s.Length && char.IsLetter(s[i + 1]));
                sb.Append(final ? '\u03C2' : '\u03C3');
            }
            else sb.Append(c);
        }
        return sb.ToString().ToLowerInvariant();
    }

    /// <summary>String(value) for a JavaScript number.</summary>
    public static string Number(double value)
    {
        if (double.IsNaN(value)) return "NaN";
        if (double.IsPositiveInfinity(value)) return "Infinity";
        if (double.IsNegativeInfinity(value)) return "-Infinity";
        if (value == 0) return "0";
        var sign = value < 0 ? "-" : "";
        var r = Math.Abs(value).ToString("R", CultureInfo.InvariantCulture);
        var e = r.IndexOfAny(new[] { 'E', 'e' });
        var exponent = e < 0 ? 0 : int.Parse(r.Substring(e + 1), CultureInfo.InvariantCulture);
        var mantissa = e < 0 ? r : r.Substring(0, e);
        var dot = mantissa.IndexOf('.');
        var digits = mantissa.Replace(".", "");
        var point = (dot < 0 ? mantissa.Length : dot) + exponent;
        var lead = 0;
        while (lead < digits.Length - 1 && digits[lead] == '0') lead++;
        digits = digits.Substring(lead);
        point -= lead;
        digits = digits.TrimEnd('0');
        if (digits.Length == 0) return "0";
        if (point > -6 && point <= 21)
        {
            if (point <= 0) return $"{sign}0.{new string('0', -point)}{digits}";
            if (point >= digits.Length) return $"{sign}{digits}{new string('0', point - digits.Length)}";
            return $"{sign}{digits.Substring(0, point)}.{digits.Substring(point)}";
        }
        var exp = point - 1;
        var m = digits.Length > 1 ? $"{digits[0]}.{digits.Substring(1)}" : digits;
        return $"{sign}{m}e{(exp > 0 ? "+" : "-")}{Math.Abs(exp)}";
    }

    // ---- JSON as JSON.parse and JSON.stringify do it ----

    /// <summary>JSON.parse: duplicate keys keep the last value, lone surrogates stay, numbers are doubles. Throws FormatException.</summary>
    public static JsonNode? ParseJson(string text)
    {
        var p = new JsonParser(text);
        p.SkipWs();
        var value = p.Value();
        p.SkipWs();
        if (!p.End) throw new FormatException("Unexpected text after the JSON value.");
        return value;
    }

    /// <summary>Parses, or says it could not.</summary>
    public static bool TryParseJson(string text, out JsonNode? value)
    {
        try
        {
            value = ParseJson(text);
            return true;
        }
        catch (FormatException)
        {
            value = null;
            return false;
        }
    }

    /// <summary>JSON.stringify without spaces: non-ASCII kept, lone surrogates escaped.</summary>
    public static string Stringify(JsonNode? node)
    {
        var sb = new StringBuilder();
        Write(sb, node);
        return sb.ToString();
    }

    private static void Write(StringBuilder sb, JsonNode? node)
    {
        switch (node)
        {
            case null:
                sb.Append("null");
                return;
            case JsonObject o:
                sb.Append('{');
                var first = true;
                foreach (var (k, v) in o)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteString(sb, k);
                    sb.Append(':');
                    Write(sb, v);
                }
                sb.Append('}');
                return;
            case JsonArray a:
                sb.Append('[');
                for (var i = 0; i < a.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    Write(sb, a[i]);
                }
                sb.Append(']');
                return;
            case JsonValue v:
                if (v.TryGetValue<string>(out var s)) WriteString(sb, s);
                else if (v.TryGetValue<bool>(out var b)) sb.Append(b ? "true" : "false");
                else if (TryNumber(v, out var d)) sb.Append(double.IsFinite(d) ? Number(d) : "null");
                else sb.Append(v.ToJsonString());
                return;
        }
    }

    internal static bool TryNumber(JsonNode? node, out double value)
    {
        value = 0;
        if (node is not JsonValue v) return false;
        if (v.TryGetValue<double>(out value)) return true;
        if (v.TryGetValue<int>(out var i)) { value = i; return true; }
        if (v.TryGetValue<long>(out var l)) { value = l; return true; }
        if (v.TryGetValue<float>(out var f)) { value = f; return true; }
        if (v.TryGetValue<decimal>(out var m)) { value = (double)m; return true; }
        return false;
    }

    private static void WriteString(StringBuilder sb, string s)
    {
        sb.Append('"');
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) { sb.Append(c).Append(s[i + 1]); i++; }
                    else if (char.IsSurrogate(c)) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
    }

    private sealed class JsonParser
    {
        private readonly string _s;
        private int _i;

        public JsonParser(string s) => _s = s;

        public bool End => _i >= _s.Length;

        public void SkipWs()
        {
            while (_i < _s.Length && _s[_i] is ' ' or '\t' or '\n' or '\r') _i++;
        }

        private FormatException Fail() => new($"Unexpected JSON at {_i}.");

        public JsonNode? Value()
        {
            if (End) throw Fail();
            var c = _s[_i];
            switch (c)
            {
                case '{': return Object();
                case '[': return Array();
                case '"': return JsonValue.Create(String());
                case 't': Word("true"); return JsonValue.Create(true);
                case 'f': Word("false"); return JsonValue.Create(false);
                case 'n': Word("null"); return null;
                default:
                    if (c == '-' || c is >= '0' and <= '9') return JsonValue.Create(NumberValue());
                    throw Fail();
            }
        }

        private void Word(string word)
        {
            if (string.CompareOrdinal(_s, _i, word, 0, word.Length) != 0) throw Fail();
            _i += word.Length;
        }

        private JsonObject Object()
        {
            _i++;
            var o = new JsonObject();
            SkipWs();
            if (!End && _s[_i] == '}') { _i++; return o; }
            while (true)
            {
                SkipWs();
                if (End || _s[_i] != '"') throw Fail();
                var key = String();
                SkipWs();
                if (End || _s[_i] != ':') throw Fail();
                _i++;
                SkipWs();
                var value = Value();
                // A repeated key keeps its first place and takes the last value, as in JavaScript.
                o[key] = value;
                SkipWs();
                if (End) throw Fail();
                if (_s[_i] == ',') { _i++; continue; }
                if (_s[_i] == '}') { _i++; return o; }
                throw Fail();
            }
        }

        private JsonArray Array()
        {
            _i++;
            var a = new JsonArray();
            SkipWs();
            if (!End && _s[_i] == ']') { _i++; return a; }
            while (true)
            {
                SkipWs();
                a.Add(Value());
                SkipWs();
                if (End) throw Fail();
                if (_s[_i] == ',') { _i++; continue; }
                if (_s[_i] == ']') { _i++; return a; }
                throw Fail();
            }
        }

        private string String()
        {
            _i++;
            var sb = new StringBuilder();
            while (true)
            {
                if (End) throw Fail();
                var c = _s[_i++];
                if (c == '"') return sb.ToString();
                if (c < 0x20) throw Fail();
                if (c != '\\') { sb.Append(c); continue; }
                if (End) throw Fail();
                var e = _s[_i++];
                switch (e)
                {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        if (_i + 4 > _s.Length || !int.TryParse(_s.AsSpan(_i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var code)) throw Fail();
                        sb.Append((char)code);
                        _i += 4;
                        break;
                    default: throw Fail();
                }
            }
        }

        private double NumberValue()
        {
            var start = _i;
            if (_s[_i] == '-') _i++;
            if (End) throw Fail();
            if (_s[_i] == '0') _i++;
            else if (_s[_i] is >= '1' and <= '9') while (!End && char.IsAsciiDigit(_s[_i])) _i++;
            else throw Fail();
            if (!End && _s[_i] == '.')
            {
                _i++;
                if (End || !char.IsAsciiDigit(_s[_i])) throw Fail();
                while (!End && char.IsAsciiDigit(_s[_i])) _i++;
            }
            if (!End && _s[_i] is 'e' or 'E')
            {
                _i++;
                if (!End && _s[_i] is '+' or '-') _i++;
                if (End || !char.IsAsciiDigit(_s[_i])) throw Fail();
                while (!End && char.IsAsciiDigit(_s[_i])) _i++;
            }
            return double.Parse(_s.AsSpan(start, _i - start), NumberStyles.Float, CultureInfo.InvariantCulture);
        }
    }

    // ---- reading parsed JSON the way the TypeScript code tests its types ----

    internal static string? Str(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    internal static bool IsTrue(JsonNode? node) => node is JsonValue v && v.TryGetValue<bool>(out var b) && b;

    internal static bool IsBool(JsonNode? node, out bool value)
    {
        value = false;
        return node is JsonValue v && v.TryGetValue(out value);
    }

    internal static bool IsFinite(JsonNode? node, out double value) => TryNumber(node, out value) && double.IsFinite(value);
}
