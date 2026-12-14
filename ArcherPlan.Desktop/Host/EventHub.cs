using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;

namespace ArcherPlan.Desktop.Host;

/// <summary>Server-Sent Events fan-out for the web UI (GET /api/events).</summary>
internal sealed class EventHub
{
    private readonly ConcurrentDictionary<Guid, Client> _clients = new();
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed class Client
    {
        public required HttpListenerResponse Response { get; init; }
        public SemaphoreSlim Gate { get; } = new(1, 1);
    }

    public int ClientCount => _clients.Count;

    public static string Format(string type, object? payload)
    {
        var data = payload is JsonElement element ? element.GetRawText() : JsonSerializer.Serialize(payload, Json);
        return $"event: {type}\ndata: {data}\n\n";
    }

    public async Task AcceptAsync(HttpListenerContext context, CancellationToken shutdown)
    {
        var response = context.Response;
        response.StatusCode = 200;
        response.ContentType = "text/event-stream; charset=utf-8";
        response.Headers["Cache-Control"] = "no-store";
        response.Headers["X-Accel-Buffering"] = "no";
        response.SendChunked = true;
        var id = Guid.NewGuid();
        var client = new Client { Response = response };
        _clients[id] = client;
        try
        {
            await WriteAsync(client, Format("hello", new { at = DateTimeOffset.Now }));
            while (!shutdown.IsCancellationRequested)
            {
                await Task.Delay(15000, shutdown);
                if (!await WriteAsync(client, ": heartbeat\n\n")) break;
            }
        }
        catch { }
        finally
        {
            _clients.TryRemove(id, out _);
            try { response.Close(); } catch { }
        }
    }

    public void Publish(string type, object? payload)
    {
        if (_clients.IsEmpty) return;
        var frame = Format(type, payload);
        foreach (var (id, client) in _clients)
        {
            _ = Task.Run(async () => { if (!await WriteAsync(client, frame)) _clients.TryRemove(id, out _); });
        }
    }

    private static async Task<bool> WriteAsync(Client client, string frame)
    {
        await client.Gate.WaitAsync();
        try
        {
            var bytes = Encoding.UTF8.GetBytes(frame);
            await client.Response.OutputStream.WriteAsync(bytes);
            await client.Response.OutputStream.FlushAsync();
            return true;
        }
        catch { return false; }
        finally { client.Gate.Release(); }
    }
}
