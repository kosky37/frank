using System.Text.Json;
using System.Text.Json.Nodes;
using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

public static class DaneEndpoints
{
    private const string PrefiksFoto = "foto:";

    public static void Map(WebApplication app)
    {
        var m = app.MapGroup("/api/magazyn");
        m.MapGet("/", async (AppDbContext db) =>
        {
            var o = new JsonObject();
            foreach (var w in await db.Magazyn.AsNoTracking().Where(x => !x.Klucz.StartsWith(PrefiksFoto)).ToListAsync())
                o[w.Klucz] = JsonNode.Parse(w.Json);
            return Results.Ok(o);
        });
        m.MapGet("/{klucz}", async (string klucz, AppDbContext db) =>
            await db.Magazyn.FindAsync(klucz) is { } w ? Results.Content(w.Json, "application/json") : Results.NoContent());
        m.MapPut("/{klucz}", async (string klucz, JsonElement wartosc, AppDbContext db) =>
        {
            if (klucz.Length > 200) return Results.BadRequest(new { code = "ZLY_KLUCZ", message = "Klucz jest za długi." });
            var w = await db.Magazyn.FindAsync(klucz);
            if (w is null) db.Magazyn.Add(w = new WpisMagazynu { Klucz = klucz });
            w.Json = wartosc.GetRawText();
            w.Zmieniono = JpkV7Builder.CzasPolski().ToString("O");
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
        m.MapDelete("/{klucz}", async (string klucz, AppDbContext db) =>
        {
            await db.Magazyn.Where(x => x.Klucz == klucz).ExecuteDeleteAsync();
            return Results.NoContent();
        });

        var b = app.MapGroup("/api/backup");
        b.MapGet("/", (BackupService backup) => Results.Ok(new { katalog = backup.Katalog, pliki = backup.Lista() }));
        b.MapPost("/", async (AppDbContext db, BackupService backup, CancellationToken ct) =>
            Results.Ok(await backup.Zapisz(db, "reczny", ct)));
        b.MapGet("/{nazwa}", (string nazwa, BackupService backup) =>
            backup.SciezkaPliku(nazwa) is { } p
                ? Results.File(Path.GetFullPath(p), "application/json", nazwa)
                : Results.NotFound(new { code = "BRAK_PLIKU", message = "Nie ma takiego backupu." }));
        b.MapPost("/{nazwa}/przywroc", async (string nazwa, AppDbContext db, BackupService backup, CancellationToken ct) =>
            backup.SciezkaPliku(nazwa) is { } p
                ? await Importuj(await File.ReadAllTextAsync(p, ct), db, backup, ct)
                : Results.NotFound(new { code = "BRAK_PLIKU", message = "Nie ma takiego backupu." }));
        b.MapPost("/sprawdz", async (HttpRequest req, CancellationToken ct) =>
        {
            try { return Results.Ok(BackupService.Sprawdz(await Tresc(req, ct))); }
            catch (BackupException e) { return Results.BadRequest(new { code = "ZLY_BACKUP", message = e.Message }); }
        }).WithMetadata(new DisableRequestSizeLimitAttribute());
        b.MapPost("/import", async (HttpRequest req, AppDbContext db, BackupService backup, CancellationToken ct) =>
            await Importuj(await Tresc(req, ct), db, backup, ct)).WithMetadata(new DisableRequestSizeLimitAttribute());
    }

    private static async Task<string> Tresc(HttpRequest req, CancellationToken ct)
    {
        using var r = new StreamReader(req.Body);
        return await r.ReadToEndAsync(ct);
    }

    private static async Task<IResult> Importuj(string json, AppDbContext db, BackupService backup, CancellationToken ct)
    {
        try { return Results.Ok(await backup.Importuj(db, json, ct)); }
        catch (BackupException e) { return Results.BadRequest(new { code = "ZLY_BACKUP", message = e.Message }); }
        catch (DbUpdateException)
        {
            return Results.BadRequest(new { code = "ZLY_BACKUP", message = "Backup zawiera niekompletne rekordy — nic nie zostało zmienione." });
        }
    }
}
