using System.Text;
using System.Text.RegularExpressions;
using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

public static partial class WysylkiEndpoints
{
    public sealed record ReczneReq(
        string Typ, string Formularz, string Okres, string? DataWyslania = null,
        string? NumerReferencyjny = null, string? Opis = null, int CelZlozenia = 1);

    public sealed record ImportReq(string? Zrodlo, List<ImportWpis>? Wpisy, bool Podglad = false);

    [GeneratedRegex(@"^\d{4}(-(0[1-9]|1[0-2]))?$")]
    private static partial Regex WzorOkresu();

    public static string Teraz() => JpkV7Builder.CzasPolski().ToString("yyyy-MM-ddTHH:mm:sszzz");

    public static void Map(WebApplication app)
    {
        var g = app.MapGroup("/api/wysylki");

        g.MapGet("/", async (AppDbContext db) =>
            (await db.Wysylki.AsNoTracking().ToListAsync())
            .OrderByDescending(w => w.DataWyslania, StringComparer.Ordinal)
            .Select(WysylkaDto.Z).ToList());

        g.MapPost("/reczne", async (List<ReczneReq> lista, AppDbContext db) =>
        {
            foreach (var r in lista)
            {
                if (r.Typ is not ("jpk" or "zus" or "pit") || !WzorOkresu().IsMatch(r.Okres) || string.IsNullOrWhiteSpace(r.Formularz))
                    return Results.BadRequest(new { code = "ZLE_DANE", message = "Podaj rodzaj deklaracji i okres." });
                if (r.DataWyslania is { Length: > 0 } d && !DateOnly.TryParse(d, out _))
                    return Results.BadRequest(new { code = "ZLE_DANE", message = "Data wysłania: RRRR-MM-DD." });
            }
            var pominieto = 0;
            foreach (var r in lista)
            {
                var cel = r.CelZlozenia == 2 ? 2 : 1;
                var wyslane = await db.Wysylki.Where(w => w.Typ == r.Typ && w.Okres == r.Okres && w.CelZlozenia == cel
                    && (w.Status == "wyslana" || w.Status == "przyjeta")).ToListAsync();
                if (wyslane.Any(w => cel == 1 || w.DataWyslania.StartsWith(r.DataWyslania ?? "", StringComparison.Ordinal)))
                {
                    pominieto++;
                    continue;
                }
                var przygotowana = await db.Wysylki.FirstOrDefaultAsync(w =>
                    w.Typ == r.Typ && w.Okres == r.Okres && w.Status == "przygotowana");
                var w = przygotowana ?? new Wysylka { Typ = r.Typ, Okres = r.Okres, Zrodlo = "recznie" };
                w.Formularz = r.Formularz;
                w.CelZlozenia = cel;
                w.Status = "wyslana";
                w.DataWyslania = r.DataWyslania ?? "";
                w.NumerReferencyjny = string.IsNullOrWhiteSpace(r.NumerReferencyjny) ? null : r.NumerReferencyjny.Trim();
                w.Opis = string.IsNullOrWhiteSpace(r.Opis) ? "Oznaczone ręcznie jako wysłane." : r.Opis.Trim();
                if (przygotowana is null) db.Wysylki.Add(w);
                await db.SaveChangesAsync();
            }
            return Results.Ok(new { zapisano = lista.Count - pominieto, pominieto });
        });

        g.MapPost("/import", async (ImportReq req, AppDbContext db, CancellationToken ct) =>
        {
            try
            {
                return Results.Ok(await ImportWysylek.Importuj(db, req.Zrodlo, req.Wpisy ?? [], req.Podglad, ct));
            }
            catch (ImportException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
        });

        g.MapPost("/{id}/odswiez", async (string id, AppDbContext db, JpkGateway jpk, KsefClient ksef, EDeklaracjeGateway edek, CancellationToken ct) =>
        {
            var w = await db.Wysylki.FindAsync(id);
            if (w is null) return Results.NotFound(new { code = "BRAK_WPISU", message = "Nie znaleziono wysyłki." });
            if (w.Zrodlo != "frank" || string.IsNullOrEmpty(w.NumerReferencyjny) || w.Typ is not ("jpk" or "ksef" or "pit") || (w.Typ == "pit" && w.KodStatusu is null))
                return Results.BadRequest(new { code = "BEZ_STATUSU", message = "Dla tego wpisu nie ma statusu do pobrania." });
            try
            {
                if (w.Typ == "pit")
                {
                    PitEndpoints.Zapisz(w, await edek.PobierzStan(w.NumerReferencyjny, ct), edek.Testowa);
                }
                else if (w.Typ == "jpk")
                {
                    var s = await jpk.PobierzStatus("prod", w.NumerReferencyjny, ct);
                    Zastosuj(w, s.Kod, s.Opis, s.Upo);
                }
                else
                {
                    var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
                    if (string.IsNullOrEmpty(w.SesjaRef))
                        return Results.BadRequest(new { code = "BEZ_STATUSU", message = "Dla tego wpisu nie ma statusu do pobrania." });
                    var dostep = await KsefPoswiadczenia.Wczytaj(db, u, ct);
                    if (dostep.Metoda(DateTimeOffset.UtcNow) is null)
                        return Results.BadRequest(new { code = "BRAK_LOGOWANIA", message = dostep.PowodBraku(DateTimeOffset.UtcNow) });
                    var sesja = await ksef.Zaloguj("prod", dostep, ct);
                    var s = await ksef.StatusFaktury("prod", sesja, w.SesjaRef, w.NumerReferencyjny, ct);
                    var upo = s.Kod == 200 ? await ksef.PobierzUpo("prod", sesja, w.SesjaRef, w.NumerReferencyjny, ct) : null;
                    Zastosuj(w, s.Kod, s.KsefNumber is null ? s.Opis : $"Nr KSeF {s.KsefNumber}", upo);
                    if (w.DokumentId is not null && await db.SalesInvoices.FindAsync(w.DokumentId) is { } f)
                    {
                        if (!string.IsNullOrEmpty(s.KsefNumber)) f.KsefId = s.KsefNumber;
                        else if (s.Kod >= 400 && f.Status == "w_ksef" && !JpkV7Builder.CzyNrKsef(f.KsefId)) f.Status = "wystawiona";
                    }
                }
                await db.SaveChangesAsync(CancellationToken.None);
                return Results.Ok(WysylkaDto.Z(w));
            }
            catch (Exception e) when (e is JpkException or KsefException or EDeklaracjeException or HttpRequestException)
            {
                return Results.Json(new { code = "STATUS_BLAD", message = e.Message }, statusCode: 502);
            }
        });

        g.MapGet("/{id}/{plik}", async (string id, string plik, AppDbContext db) =>
        {
            var w = await db.Wysylki.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            var tresc = plik switch { "upo" => w?.Upo, "xml" => w?.Xml, _ => null };
            if (w is null || string.IsNullOrEmpty(tresc))
                return Results.NotFound(new { code = "BRAK_PLIKU", message = "Ten wpis nie ma takiego pliku." });
            var nazwa = $"{(plik == "upo" ? "UPO-" : "")}{w.Formularz.Replace(' ', '-').Replace('/', '-')}-{w.Okres}.xml";
            return Results.File(Encoding.UTF8.GetBytes(tresc), "application/xml", nazwa);
        });

        g.MapDelete("/{id}", async (string id, AppDbContext db) =>
        {
            var w = await db.Wysylki.FindAsync(id);
            if (w is null) return Results.NoContent();
            if (w.Zrodlo == "frank" && w.Status is not ("przygotowana" or "odrzucona") && w.Typ != "zus" && !(w.Typ == "pit" && w.KodStatusu is null or 0))
                return Results.Json(new { code = "PRAWDZIWA_WYSYLKA", message = "Nie można usunąć wysyłki, która trafiła do urzędu." }, statusCode: 409);
            db.Wysylki.Remove(w);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    public static void Zastosuj(Wysylka w, int kod, string? opis, string? upo)
    {
        w.KodStatusu = kod;
        if (!string.IsNullOrWhiteSpace(opis)) w.Opis = opis.Trim();
        if (!string.IsNullOrEmpty(upo)) w.Upo = upo;
        w.Status = kod == 200 ? "przyjeta" : kod >= 400 ? "odrzucona" : "wyslana";
    }
}
