using Klavoz.Server;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Microsoft.AspNetCore.Builder;

/// <summary>Maps the Klavoz HTTP API into an ASP.NET Core app.</summary>
public static class KlavozEndpointExtensions
{
    /// <summary>
    /// Serves GET /health, GET /v1/config, POST /v1/tour/next, POST /v1/tour/finish, GET /v1/tour/stats and POST /v1/chat
    /// (server-sent events) under prefix, such as app.MapKlavoz("/klavoz", options).
    /// </summary>
    public static RouteGroupBuilder MapKlavoz(this IEndpointRouteBuilder endpoints, string prefix, KlavozOptions options)
    {
        var logger = options.Logger ?? endpoints.ServiceProvider.GetService<ILoggerFactory>()?.CreateLogger("Klavoz");
        var server = new KlavozServer(options, logger);
        return endpoints.MapKlavoz(prefix, server);
    }

    /// <inheritdoc cref="MapKlavoz(IEndpointRouteBuilder, string, KlavozOptions)"/>
    public static RouteGroupBuilder MapKlavoz(this IEndpointRouteBuilder endpoints, string prefix, Action<KlavozOptions> configure)
    {
        var options = new KlavozOptions();
        configure(options);
        return endpoints.MapKlavoz(prefix, options);
    }

    /// <summary>Serves a KlavozServer you built yourself (to read its Config() or Stats() elsewhere).</summary>
    public static RouteGroupBuilder MapKlavoz(this IEndpointRouteBuilder endpoints, string prefix, KlavozServer server)
    {
        var group = endpoints.MapGroup(NormalizePrefix(prefix));
        // One catch-all route: the server answers 404, 405 and OPTIONS itself, as the Node server does.
        group.Map("/{**klavozPath}", (HttpContext context) => server.HandleAsync(context, context.Request.RouteValues["klavozPath"] as string ?? ""))
            .WithDisplayName("Klavoz")
            .ExcludeFromDescription();
        return group;
    }

    private static string NormalizePrefix(string prefix)
    {
        var p = (prefix ?? "").Trim().TrimEnd('/');
        return p.Length == 0 ? "" : p.StartsWith('/') ? p : "/" + p;
    }
}
