using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Frank.Api.Data;
using Frank.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Services;

public sealed class BackupException(string message) : Exception(message);

public sealed record BackupPlik(string Nazwa, string Data, string Powod, long Rozmiar);

public sealed record BackupLiczby(int Faktury, int Koszty, int Kontrahenci, int Wysylki, int Dodatkowe, bool TokenKsef, bool CertyfikatKsef);

public sealed partial class BackupService(string katalog)
{
    public const int Wersja = 2;
    private static readonly SemaphoreSlim Blokada = new(1, 1);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    [GeneratedRegex(@"^frank-backup-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?_([a-z-]+)\.json$")]
    private static partial Regex WzorNazwy();

    public string Katalog => katalog;

    public static string ResolveKatalog(string? katalogEnv, string dbPath) =>
        string.IsNullOrWhiteSpace(katalogEnv)
            ? Path.Combine(Path.GetDirectoryName(dbPath) ?? ".", "backups")
            : katalogEnv;

    public async Task<JsonObject> ZbierzDane(AppDbContext db, CancellationToken ct = default)
    {
        var ustawienia = await db.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.Id == 1, ct) ?? new TaxpayerSettings();
        var magazyn = new JsonObject();
        foreach (var m in await db.Magazyn.AsNoTracking().OrderBy(m => m.Klucz).ToListAsync(ct))
            magazyn[m.Klucz] = JsonNode.Parse(m.Json);
        var certyfikat = await db.CertyfikatyKsef.AsNoTracking().FirstOrDefaultAsync(ct);
        return new JsonObject
        {
            ["sales"] = JsonSerializer.SerializeToNode(
                (await db.SalesInvoices.AsNoTracking().OrderBy(s => s.Id).ToListAsync(ct)).Select(DtoMapper.ToDto), Json),
            ["costs"] = JsonSerializer.SerializeToNode(
                (await db.CostInvoices.AsNoTracking().OrderBy(c => c.Id).ToListAsync(ct)).Select(DtoMapper.ToDto), Json),
            ["contractors"] = JsonSerializer.SerializeToNode(
                (await db.Contractors.AsNoTracking().OrderBy(c => c.Id).ToListAsync(ct)).Select(DtoMapper.ToDto), Json),
            ["settings"] = JsonSerializer.SerializeToNode(ustawienia, Json),
            ["magazyn"] = magazyn,
            ["wysylki"] = JsonSerializer.SerializeToNode(
                await db.Wysylki.AsNoTracking().OrderBy(w => w.Id).ToListAsync(ct), Json),
            ["certyfikatKsef"] = certyfikat is null ? null : JsonSerializer.SerializeToNode(certyfikat, Json),
        };
    }

    public async Task<string> Eksport(AppDbContext db, CancellationToken ct = default) =>
        Opakuj(await ZbierzDane(db, ct));

    private static string Opakuj(JsonObject dane) => new JsonObject
    {
        ["app"] = "frank",
        ["version"] = Wersja,
        ["exportedAt"] = JpkV7Builder.CzasPolski().ToString("yyyy-MM-ddTHH:mm:sszzz", CultureInfo.InvariantCulture),
        ["suma"] = Suma(dane),
        ["data"] = dane,
    }.ToJsonString(Json);

    private static string Suma(JsonObject dane) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(dane.ToJsonString()))).ToLowerInvariant();

    public async Task<BackupPlik> Zapisz(AppDbContext db, string powod, CancellationToken ct = default)
    {
        await Blokada.WaitAsync(ct);
        try { return await ZapiszDane(await ZbierzDane(db, ct), powod, ct); }
        finally { Blokada.Release(); }
    }

    public async Task<BackupPlik?> ZapiszJesliTrzeba(AppDbContext db, DateTimeOffset teraz, CancellationToken ct = default)
    {
        await Blokada.WaitAsync(ct);
        try
        {
            var dane = await ZbierzDane(db, ct);
            var ostatni = Lista().FirstOrDefault();
            if (ostatni is not null && ostatni.Data[..10] == teraz.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                && await OdczytajSume(ostatni.Nazwa, ct) == Suma(dane))
                return null;
            var plik = await ZapiszDane(dane, "auto", ct);
            foreach (var stary in DoUsuniecia(Lista().Select(p => (p.Nazwa, p.Data)), teraz))
                File.Delete(Path.Combine(katalog, stary));
            return plik;
        }
        finally { Blokada.Release(); }
    }

    private async Task<BackupPlik> ZapiszDane(JsonObject dane, string powod, CancellationToken ct)
    {
        Directory.CreateDirectory(katalog);
        var znacznik = JpkV7Builder.CzasPolski().ToString("yyyy-MM-dd_HH-mm-ss", CultureInfo.InvariantCulture);
        var nazwa = $"frank-backup-{znacznik}_{powod}.json";
        for (var i = 2; File.Exists(Path.Combine(katalog, nazwa)); i++)
            nazwa = $"frank-backup-{znacznik}-{i}_{powod}.json";
        var cel = Path.Combine(katalog, nazwa);
        var tymczasowy = cel + ".tmp";
        await using (var fs = new FileStream(tymczasowy, FileMode.Create, FileAccess.Write))
        {
            await fs.WriteAsync(Encoding.UTF8.GetBytes(Opakuj(dane)), ct);
            fs.Flush(true);
        }
        File.Move(tymczasowy, cel, true);
        return Opisz(cel)!;
    }

    private async Task<string?> OdczytajSume(string nazwa, CancellationToken ct)
    {
        try
        {
            var bufor = new char[600];
            using var r = new StreamReader(Path.Combine(katalog, nazwa));
            var n = await r.ReadBlockAsync(bufor.AsMemory(), ct);
            var m = Regex.Match(new string(bufor, 0, n), "\"suma\":\\s*\"([0-9a-f]{64})\"");
            return m.Success ? m.Groups[1].Value : null;
        }
        catch (IOException) { return null; }
    }

    public List<BackupPlik> Lista() =>
        !Directory.Exists(katalog)
            ? []
            : [.. Directory.EnumerateFiles(katalog, "frank-backup-*.json")
                .Select(Opisz).OfType<BackupPlik>()
                .OrderByDescending(p => p.Data, StringComparer.Ordinal)
                .ThenByDescending(p => p.Nazwa, StringComparer.Ordinal)];

    private static BackupPlik? Opisz(string sciezka)
    {
        var nazwa = Path.GetFileName(sciezka);
        var m = WzorNazwy().Match(nazwa);
        return m.Success
            ? new BackupPlik(nazwa, $"{m.Groups[1].Value}T{m.Groups[2].Value}:{m.Groups[3].Value}:{m.Groups[4].Value}",
                m.Groups[5].Value, new FileInfo(sciezka).Length)
            : null;
    }

    public string? SciezkaPliku(string nazwa)
    {
        if (!WzorNazwy().IsMatch(nazwa)) return null;
        var p = Path.Combine(katalog, nazwa);
        return File.Exists(p) ? p : null;
    }

    public static List<string> DoUsuniecia(IEnumerable<(string Nazwa, string Data)> pliki, DateTimeOffset teraz)
    {
        var lista = pliki.OrderByDescending(p => p.Data, StringComparer.Ordinal).ToList();
        var zostaja = lista.Take(20).Select(p => p.Nazwa).ToHashSet();
        var granica = teraz.AddDays(-30).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        foreach (var g in lista.Where(p => string.CompareOrdinal(p.Data[..10], granica) >= 0).GroupBy(p => p.Data[..10]))
            zostaja.Add(g.First().Nazwa);
        foreach (var g in lista.GroupBy(p => p.Data[..7]))
            zostaja.Add(g.First().Nazwa);
        return [.. lista.Select(p => p.Nazwa).Where(n => !zostaja.Contains(n))];
    }

    private sealed record Zawartosc(
        List<SalesInvoice> Faktury, List<CostInvoice> Koszty, List<Contractor> Kontrahenci,
        TaxpayerSettings Ustawienia, List<WpisMagazynu>? Magazyn, List<Wysylka>? Wysylki,
        CertyfikatKsef? Certyfikat);

    public static BackupLiczby Sprawdz(string json)
    {
        var z = Parsuj(json);
        return Policz(z);
    }

    private static BackupLiczby Policz(Zawartosc z) => new(
        z.Faktury.Count, z.Koszty.Count, z.Kontrahenci.Count, z.Wysylki?.Count ?? 0, z.Magazyn?.Count ?? 0,
        !string.IsNullOrWhiteSpace(z.Ustawienia.KsefToken), z.Certyfikat is not null);

    public async Task<BackupLiczby> Importuj(AppDbContext db, string json, CancellationToken ct = default)
    {
        var z = Parsuj(json);
        await Zapisz(db, "przed-importem", ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var obecne = await db.Settings.FirstOrDefaultAsync(s => s.Id == 1, ct);
        if (string.IsNullOrWhiteSpace(z.Ustawienia.KsefToken))
        {
            z.Ustawienia.KsefToken = obecne?.KsefToken;
            z.Ustawienia.KsefTokenZapisano = obecne?.KsefTokenZapisano;
        }
        if (string.IsNullOrWhiteSpace(z.Ustawienia.GusApiKey)) z.Ustawienia.GusApiKey = obecne?.GusApiKey;

        await db.SalesInvoices.ExecuteDeleteAsync(ct);
        await db.CostInvoices.ExecuteDeleteAsync(ct);
        await db.Contractors.ExecuteDeleteAsync(ct);
        db.SalesInvoices.AddRange(z.Faktury);
        db.CostInvoices.AddRange(z.Koszty);
        db.Contractors.AddRange(z.Kontrahenci);
        if (z.Magazyn is not null)
        {
            await db.Magazyn.ExecuteDeleteAsync(ct);
            db.Magazyn.AddRange(z.Magazyn);
        }
        if (z.Wysylki is not null)
        {
            await db.Wysylki.ExecuteDeleteAsync(ct);
            db.Wysylki.AddRange(z.Wysylki);
        }
        if (z.Certyfikat is not null)
        {
            await db.CertyfikatyKsef.ExecuteDeleteAsync(ct);
            db.CertyfikatyKsef.Add(z.Certyfikat);
        }
        if (obecne is null) db.Settings.Add(z.Ustawienia);
        else db.Entry(obecne).CurrentValues.SetValues(z.Ustawienia);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Policz(z);
    }

    private static Zawartosc Parsuj(string json)
    {
        JsonObject root;
        try { root = JsonNode.Parse(json) as JsonObject ?? throw new BackupException("Backup ma zły format."); }
        catch (JsonException) { throw new BackupException("To nie jest poprawny plik JSON."); }
        if ((root["app"] as JsonValue)?.ToString() != "frank") throw new BackupException("To nie jest backup Franka.");
        if (!int.TryParse(root["version"]?.ToString(), out var wersja) || wersja < 1)
            throw new BackupException("Backup nie ma numeru wersji.");
        if (wersja > Wersja) throw new BackupException("Backup pochodzi z nowszej wersji Franka — zaktualizuj aplikację.");
        if (root["data"] is not JsonObject dane) throw new BackupException("Backup nie zawiera danych.");
        if (dane["sales"] is not JsonArray || dane["costs"] is not JsonArray || dane["settings"] is not JsonObject)
            throw new BackupException("Backup jest niekompletny (brakuje faktur, kosztów albo ustawień).");
        try
        {
            var faktury = Czytaj<SalesInvoiceDto>(dane["sales"]);
            var koszty = Czytaj<CostInvoiceDto>(dane["costs"]);
            var kontrahenci = Czytaj<ContractorDto>(dane["contractors"]);
            if (faktury.Any(f => string.IsNullOrWhiteSpace(f.Id) || f.Kontrahent is null || f.Pozycje is null || f.Numer is null))
                throw new BackupException("Backup zawiera uszkodzoną fakturę sprzedaży.");
            if (koszty.Any(k => string.IsNullOrWhiteSpace(k.Id) || k.DataKsiegowania is null))
                throw new BackupException("Backup zawiera uszkodzony koszt.");
            Unikalne(faktury.Select(f => f.Id), "faktur");
            Unikalne(koszty.Select(k => k.Id), "kosztów");
            Unikalne(kontrahenci.Select(k => k.Id), "kontrahentów");
            List<WpisMagazynu>? magazyn = null;
            if (dane["magazyn"] is JsonObject mag)
                magazyn = [.. mag.Select(kv => new WpisMagazynu
                {
                    Klucz = kv.Key,
                    Json = kv.Value?.ToJsonString() ?? "null",
                    Zmieniono = JpkV7Builder.CzasPolski().ToString("O", CultureInfo.InvariantCulture),
                })];
            var wysylki = dane["wysylki"] is JsonArray ? Czytaj<Wysylka>(dane["wysylki"]) : null;
            if (wysylki is not null) Unikalne(wysylki.Select(w => w.Id), "wysyłek");
            var certyfikat = dane["certyfikatKsef"]?.Deserialize<CertyfikatKsef>(Json);
            if (certyfikat is not null)
            {
                certyfikat.Id = 1;
                KsefCertyfikat.SprawdzZapisany(certyfikat);
            }
            return new Zawartosc(
                [.. faktury.Select(DtoMapper.ToEntity)], [.. koszty.Select(DtoMapper.ToEntity)],
                [.. kontrahenci.Select(DtoMapper.ToEntity)], Ustawienia((JsonObject)dane["settings"]!), magazyn, wysylki, certyfikat);
        }
        catch (CertyfikatException) { throw new BackupException("Backup ma uszkodzony certyfikat KSeF."); }
        catch (Exception e) when (e is JsonException or InvalidOperationException or NullReferenceException or FormatException)
        {
            throw new BackupException("Backup jest uszkodzony — nie udało się odczytać rekordów.");
        }
    }

    private static TaxpayerSettings Ustawienia(JsonObject zrodlo)
    {
        var o = (JsonObject)zrodlo.DeepClone();
        if (o["pkd"] is JsonArray pkd && o["pkdJson"] is null) o["pkdJson"] = pkd.ToJsonString();
        o.Remove("pkd");
        foreach (var k in o.Where(kv => kv.Value is null).Select(kv => kv.Key).ToList()) o.Remove(k);
        o["id"] = 1;
        var u = o.Deserialize<TaxpayerSettings>(Json) ?? throw new BackupException("Backup ma uszkodzone ustawienia.");
        if (u.FormaOpodatkowania is not ("skala" or "liniowy" or "ryczalt"))
            throw new BackupException("Backup ma uszkodzone ustawienia (forma opodatkowania).");
        return u;
    }

    private static List<T> Czytaj<T>(JsonNode? n) => n is null ? [] : n.Deserialize<List<T>>(Json) ?? [];

    private static void Unikalne(IEnumerable<string> ids, string co)
    {
        var widziane = new HashSet<string>();
        if (ids.Any(id => !widziane.Add(id))) throw new BackupException($"Backup zawiera zduplikowane identyfikatory {co}.");
    }
}

public sealed class BackupHarmonogram(IServiceScopeFactory zakresy, BackupService backup, ILogger<BackupHarmonogram> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
            using var zegar = new PeriodicTimer(TimeSpan.FromMinutes(5));
            do
            {
                try
                {
                    using var zakres = zakresy.CreateScope();
                    var plik = await backup.ZapiszJesliTrzeba(
                        zakres.ServiceProvider.GetRequiredService<AppDbContext>(), JpkV7Builder.CzasPolski(), stoppingToken);
                    if (plik is not null) log.LogInformation("Automatyczny backup: {Plik}", plik.Nazwa);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    log.LogError(e, "Automatyczny backup nie powiódł się");
                }
            } while (await zegar.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) { }
    }
}
