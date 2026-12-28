using System.Text.Json;
using System.Text.Json.Nodes;
using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Reference;
using Frank.Api.Services;
using Frank.Api.Tax;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

public static class ApiEndpoints
{
    public static void Map(WebApplication app)
    {
        var sales = app.MapGroup("/api/sales");
        sales.MapGet("/", async (AppDbContext db) =>
            (await db.SalesInvoices.OrderByDescending(s => s.DataSprzedazy).ToListAsync())
            .Select(DtoMapper.ToDto).ToList());
        sales.MapGet("/{id}", async (string id, AppDbContext db) =>
            await db.SalesInvoices.FindAsync(id) is { } e ? Results.Ok(DtoMapper.ToDto(e)) : Results.NotFound());
        sales.MapPost("/", async (SalesInvoiceDto dto, AppDbContext db) =>
        {
            var e = await db.SalesInvoices.FindAsync(dto.Id);
            if (e is not null) DtoMapper.ApplyTo(e, dto);
            else db.SalesInvoices.Add(e = DtoMapper.ToEntity(dto));
            await db.SaveChangesAsync();
            return Results.Created($"/api/sales/{e.Id}", DtoMapper.ToDto(e));
        });
        sales.MapPut("/{id}", async (string id, SalesInvoiceDto dto, AppDbContext db) =>
        {
            var e = await db.SalesInvoices.FindAsync(id);
            if (e is null) return Results.NotFound();
            DtoMapper.ApplyTo(e, dto);
            await db.SaveChangesAsync();
            return Results.Ok(DtoMapper.ToDto(e));
        });
        sales.MapDelete("/{id}", async (string id, AppDbContext db) =>
        {
            var e = await db.SalesInvoices.FindAsync(id);
            if (e is null) return Results.NotFound();
            db.SalesInvoices.Remove(e);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        var costs = app.MapGroup("/api/costs");
        costs.MapGet("/", async (AppDbContext db) =>
            (await db.CostInvoices.OrderByDescending(c => c.DataKsiegowania).ToListAsync())
            .Select(DtoMapper.ToDto).ToList());
        costs.MapGet("/{id}", async (string id, AppDbContext db) =>
            await db.CostInvoices.FindAsync(id) is { } e ? Results.Ok(DtoMapper.ToDto(e)) : Results.NotFound());
        costs.MapPost("/", async (CostInvoiceDto dto, AppDbContext db) =>
        {
            var e = await db.CostInvoices.FindAsync(dto.Id);
            if (e is not null) DtoMapper.ApplyTo(e, dto);
            else db.CostInvoices.Add(e = DtoMapper.ToEntity(dto));
            await db.SaveChangesAsync();
            return Results.Created($"/api/costs/{e.Id}", DtoMapper.ToDto(e));
        });
        costs.MapPut("/{id}", async (string id, CostInvoiceDto dto, AppDbContext db) =>
        {
            var e = await db.CostInvoices.FindAsync(id);
            if (e is null) return Results.NotFound();
            DtoMapper.ApplyTo(e, dto);
            await db.SaveChangesAsync();
            return Results.Ok(DtoMapper.ToDto(e));
        });
        costs.MapDelete("/{id}", async (string id, AppDbContext db) =>
        {
            var e = await db.CostInvoices.FindAsync(id);
            if (e is null) return Results.NotFound();
            db.CostInvoices.Remove(e);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        app.MapGet("/api/settings", async (AppDbContext db) =>
        {
            var s = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
            if (s.Id == 1 && await db.Settings.FindAsync(1) is null)
            {
                db.Settings.Add(s);
                await db.SaveChangesAsync();
            }
            return s;
        });
        app.MapPut("/api/settings", async (TaxpayerSettings input, AppDbContext db) =>
        {
            var s = await db.Settings.FindAsync(1);
            if (string.IsNullOrWhiteSpace(input.KsefToken)) input.KsefToken = s?.KsefToken;
            if (string.IsNullOrWhiteSpace(input.GusApiKey)) input.GusApiKey = s?.GusApiKey;
            return Results.Ok(await ZapiszUstawienia(db, s, input));
        });
        app.MapPatch("/api/settings", async (JsonObject zmiany, AppDbContext db) =>
        {
            var s = await db.Settings.FindAsync(1);
            try { return Results.Ok(await ZapiszUstawienia(db, s, PolaczUstawienia(s ?? new TaxpayerSettings(), zmiany))); }
            catch (Exception e) when (e is JsonException or InvalidOperationException)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = "Nieprawidłowa wartość ustawienia." });
            }
        });

        app.MapGet("/api/taxes/monthly", async (string month, AppDbContext db) =>
        {
            var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
            var sums = TaxAggregator.Aggregate(month,
                await db.SalesInvoices.ToListAsync(),
                await db.CostInvoices.ToListAsync(), u);
            var pit = PitCalc.ZaliczkaMiesieczna(sums, u);
            var vatDue = u.Vatowiec ? Money.Round2(sums.VatNalezny - sums.VatNaliczony) : 0m;
            var zus = ZusCalc.Miesieczny(u, null, month);
            return Results.Ok(new { sums, pit, vatDoZaplaty = vatDue, zus });
        });

        app.MapGet("/api/taxes/yearly", async (string year, AppDbContext db) =>
        {
            var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
            var sales = await db.SalesInvoices.ToListAsync();
            var costs = await db.CostInvoices.ToListAsync();
            var miesiace = sales.Select(s => s.DataSprzedazy.Length >= 7 ? s.DataSprzedazy[..7] : "")
                .Concat(costs.Select(c => c.DataKsiegowania.Length >= 7 ? c.DataKsiegowania[..7] : ""))
                .Where(m => m.StartsWith(year, StringComparison.Ordinal))
                .Distinct().OrderBy(m => m).ToList();
            var podsumowania = miesiace
                .Select(m => TaxAggregator.Aggregate(m, sales, costs, u)).ToList();
            var przychod = Money.Round2(podsumowania.Sum(s => s.PrzychodNetto));
            var koszty = Money.Round2(podsumowania.Sum(s => s.KosztyNettoPit));
            var splitRoczny = podsumowania
                .SelectMany(s => s.RyczaltSplit)
                .GroupBy(p => p.Stawka)
                .Select(g => new RyczaltSplit(g.Key, Money.Round2(g.Sum(p => p.Przychod))))
                .ToList();
            var rok = int.TryParse(year, out var y) ? y : DateTime.Today.Year;
            var skladki = Enumerable.Range(1, 12).Select(m => ZusCalc.Miesieczny(u, null, $"{rok:D4}-{m:D2}")).ToList();
            var roczny = PitCalc.Roczny(przychod, koszty,
                skladki.Sum(z => z.Spoleczne), skladki.Sum(z => z.Zdrowotna), u, splitRoczny, rok);
            return Results.Ok(new { miesiace = podsumowania, przychod, koszty, rocznyPit = roczny });
        });

        var kontrahenci = app.MapGroup("/api/kontrahenci");
        kontrahenci.MapGet("/", async (string? q, AppDbContext db) =>
        {
            var list = await db.Contractors.OrderBy(c => c.Nazwa).ToListAsync();
            if (!string.IsNullOrWhiteSpace(q))
            {
                var needle = q.Trim().ToLowerInvariant();
                list = list.Where(c =>
                    c.Nazwa.ToLowerInvariant().Contains(needle) ||
                    c.Nip.Contains(needle)).ToList();
            }
            return list.Select(DtoMapper.ToDto).ToList();
        });
        kontrahenci.MapGet("/{id}", async (string id, AppDbContext db) =>
            await db.Contractors.FindAsync(id) is { } e ? Results.Ok(DtoMapper.ToDto(e)) : Results.NotFound());
        kontrahenci.MapPost("/", async (ContractorDto dto, AppDbContext db) =>
        {
            var e = await db.Contractors.FindAsync(dto.Id);
            if (e is not null) DtoMapper.ApplyTo(e, dto);
            else db.Contractors.Add(e = DtoMapper.ToEntity(dto));
            await db.SaveChangesAsync();
            return Results.Created($"/api/kontrahenci/{e.Id}", DtoMapper.ToDto(e));
        });
        kontrahenci.MapPut("/{id}", async (string id, ContractorDto dto, AppDbContext db) =>
        {
            var e = await db.Contractors.FindAsync(id);
            if (e is null) return Results.NotFound();
            DtoMapper.ApplyTo(e, dto);
            await db.SaveChangesAsync();
            return Results.Ok(DtoMapper.ToDto(e));
        });
        kontrahenci.MapDelete("/{id}", async (string id, AppDbContext db) =>
        {
            var e = await db.Contractors.FindAsync(id);
            if (e is null) return Results.NotFound();
            db.Contractors.Remove(e);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        app.MapGet("/api/slowniki/pkd", () => Slowniki.Pkd);
        app.MapGet("/api/slowniki/ryczalt", () => Slowniki.Ryczalt);
        app.MapGet("/api/slowniki/stawki", (int? rok) =>
            Slowniki.StawkiNaRok(rok ?? DateTime.Today.Year));
        // Urzędy skarbowe ze słownika MF (kod + nazwa) — wyszukiwanie po mieście/nazwie/kodzie.
        app.MapGet("/api/slowniki/urzedy", (string? q) =>
        {
            try { return Results.Ok(UrzedySkarbowe.Szukaj(SchemasDir(), q)); }
            catch (Exception e)
            {
                return Results.Json(new { code = "SLownik_BLAD", message = $"Nie wczytano słownika urzędów: {e.Message}" }, statusCode: 502);
            }
        });

        app.MapGet("/api/rejestry/podmiot", async (string nip, RejestryService rejestry, CancellationToken ct) =>
        {
            var digits = new string([.. nip.Where(char.IsDigit)]);
            if (digits.Length != 10)
                return Results.BadRequest(new { code = "ZLY_NIP", message = "NIP musi mieć 10 cyfr." });
            try
            {
                var podmiot = await rejestry.ZnajdzPoNip(digits, ct);
                return podmiot is null
                    ? Results.NotFound(new { code = "NIE_ZNALEZIONO", message = "Nie znaleziono podmiotu w Białej Liście VAT." })
                    : Results.Ok(podmiot);
            }
            catch (OperationCanceledException)
            {
                return Results.Problem("Przekroczono czas oczekiwania na rejestry.", statusCode: 504);
            }
        });

        app.MapGet("/api/rejestry/vies", async (string kraj, string nip, RejestryService rejestry, CancellationToken ct) =>
        {
            var k = new string([.. kraj.Where(char.IsLetter)]).ToUpperInvariant();
            var v = new string([.. nip.Where(char.IsLetterOrDigit)]).ToUpperInvariant();
            if (k.Length != 2 || v.Length < 4)
                return Results.BadRequest(new { code = "ZLY_VAT_UE", message = "Podaj kod kraju (2 litery) i numer VAT UE." });
            try
            {
                var wynik = await rejestry.SprawdzVies(k, v, ct);
                return wynik is null
                    ? Results.NotFound(new { code = "NIE_ZWERYFIKOWANO", message = "VIES nie zwrócił potwierdzenia (spróbuj później)." })
                    : Results.Ok(wynik);
            }
            catch (OperationCanceledException)
            {
                return Results.Problem("Przekroczono czas oczekiwania na VIES.", statusCode: 504);
            }
        });

        app.MapGet("/api/rejestry/gus", async (string nip, AppDbContext db, RejestryService rejestry, CancellationToken ct) =>
        {
            var digits = new string([.. nip.Where(char.IsDigit)]);
            if (digits.Length is not (9 or 14))
                return Results.BadRequest(new { code = "ZLY_NIP", message = "REGON/NIP: 9 lub 14 cyfr (NIP 10-cyfrowy też działa)." });
            var klucz = (await db.Settings.FindAsync(1))?.GusApiKey;
            if (string.IsNullOrWhiteSpace(klucz))
                return Results.BadRequest(new { code = "BRAK_KLUCZA", message = "Uzupełnij klucz API GUS (BIR) w Ustawieniach → Integracje (darmowy na api.stat.gov.pl)." });
            try
            {
                var wynik = await rejestry.SprawdzGus(digits, klucz, ct);
                return wynik is null
                    ? Results.NotFound(new { code = "NIE_ZNALEZIONO", message = "GUS BIR nie zwrócił podmiotu (zły klucz albo brak wpisu)." })
                    : Results.Ok(wynik);
            }
            catch (OperationCanceledException)
            {
                return Results.Problem("Przekroczono czas oczekiwania na GUS.", statusCode: 504);
            }
        });
    }

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    public static TaxpayerSettings PolaczUstawienia(TaxpayerSettings obecne, JsonObject zmiany)
    {
        var stan = JsonSerializer.SerializeToNode(obecne, Web)!.AsObject();
        foreach (var (pole, wartosc) in zmiany)
            if (pole is not ("id" or "ksefTokenZapisano") && stan.ContainsKey(pole)) stan[pole] = wartosc?.DeepClone();
        return stan.Deserialize<TaxpayerSettings>(Web)!;
    }

    private static async Task<TaxpayerSettings> ZapiszUstawienia(AppDbContext db, TaxpayerSettings? obecne, TaxpayerSettings nowe)
    {
        nowe.Id = 1;
        nowe.FirmaNazwa ??= "";
        nowe.FirmaNip ??= "";
        nowe.FirmaRegon ??= "";
        nowe.FirmaAdres ??= "";
        nowe.FirmaEmail ??= "";
        nowe.FirmaTelefon ??= "";
        nowe.PkdJson = string.IsNullOrWhiteSpace(nowe.PkdJson) ? "[]" : nowe.PkdJson;
        nowe.KsefToken = string.IsNullOrWhiteSpace(nowe.KsefToken) ? null : nowe.KsefToken.Trim();
        nowe.KsefTokenZapisano = nowe.KsefToken is null ? null
            : nowe.KsefToken == obecne?.KsefToken ? obecne.KsefTokenZapisano
            : WysylkiEndpoints.Teraz();
        if (nowe.ZdrowotnaDoplataRoczna is not >= 0) (nowe.ZdrowotnaDoplataRoczna, nowe.ZdrowotnaDoplataRok) = (null, null);
        if (nowe.TerminPlatnosciDni is not (> 0 and <= 365)) nowe.TerminPlatnosciDni = 14;
        if (obecne is null) db.Settings.Add(nowe);
        else db.Entry(obecne).CurrentValues.SetValues(nowe);
        await db.SaveChangesAsync();
        return obecne ?? nowe;
    }

    private static string SchemasDir() =>
        Path.Combine(AppContext.BaseDirectory, "Schemas") is var a && Directory.Exists(a)
            ? a : Path.Combine(Directory.GetCurrentDirectory(), "Schemas");
}
