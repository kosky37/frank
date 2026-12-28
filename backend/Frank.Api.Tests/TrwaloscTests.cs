using System.Text.Json;
using Frank.Api.Data;
using Frank.Api.Endpoints;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Tests;

public sealed class TrwaloscTests : IDisposable
{
    private readonly string _katalog = Path.Combine(Path.GetTempPath(), "frank-test-" + Guid.NewGuid().ToString("N"));

    public TrwaloscTests() => Directory.CreateDirectory(_katalog);

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        Directory.Delete(_katalog, true);
    }

    private AppDbContext Baza(string nazwa = "a")
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite($"Data Source={Path.Combine(_katalog, nazwa + ".sqlite")}").Options);
        db.Database.EnsureCreated();
        return db;
    }

    private static async Task Wypelnij(AppDbContext db)
    {
        var u = await db.Settings.FirstOrDefaultAsync(s => s.Id == 1);
        if (u is null) db.Settings.Add(u = new TaxpayerSettings { Id = 1 });
        u.FirmaNip = "5260000001";
        u.KsefToken = "TOKEN-TESTOWY";
        u.KsefTokenZapisano = "2026-12-01";
        db.Magazyn.Add(new WpisMagazynu { Klucz = "terminy", Json = "{\"a\":\"ł\"}", Zmieniono = "x" });
        db.Wysylki.Add(new Wysylka { Typ = "jpk", Formularz = "JPK_V7K", Okres = "2026-10", Status = "przyjeta", NumerReferencyjny = "REF" });
        db.Contractors.Add(new Contractor { Id = "k1", Nazwa = "Żółć", Nip = "5260000001" });
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task Backup_EksportIImport_OdtwarzaTokenMagazynIWysylki()
    {
        var kopie = new BackupService(Path.Combine(_katalog, "kopie"));
        string json;
        using (var a = Baza()) { await Wypelnij(a); json = await kopie.Eksport(a); }
        using (var b = Baza("b"))
        {
            var liczby = await kopie.Importuj(b, json);
            Assert.True(liczby.TokenKsef);
            Assert.Equal(1, liczby.Wysylki);
        }
        using var c = Baza("b");
        Assert.Equal("TOKEN-TESTOWY", (await c.Settings.SingleAsync()).KsefToken);
        Assert.Equal("REF", (await c.Wysylki.SingleAsync()).NumerReferencyjny);
        Assert.Equal("ł", JsonDocument.Parse((await c.Magazyn.SingleAsync()).Json).RootElement.GetProperty("a").GetString());
        Assert.Equal("Żółć", (await c.Contractors.SingleAsync()).Nazwa);
        Assert.Contains(kopie.Lista(), p => p.Powod == "przed-importem");
    }

    [Fact]
    public async Task Backup_StaryFormatBezTokena_NieKasujeObecnegoTokena()
    {
        var kopie = new BackupService(Path.Combine(_katalog, "kopie"));
        using var db = Baza();
        await Wypelnij(db);
        await kopie.Importuj(db, """{"app":"frank","version":1,"data":{"sales":[],"costs":[],"contractors":[],"settings":{"formaOpodatkowania":"ryczalt","pkd":["62.01.Z"]}}}""");
        using var po = Baza();
        var u = await po.Settings.SingleAsync();
        Assert.Equal("TOKEN-TESTOWY", u.KsefToken);
        Assert.Equal("ryczalt", u.FormaOpodatkowania);
        Assert.Contains("62.01.Z", u.PkdJson);
        Assert.Equal(1, await po.Wysylki.CountAsync());
    }

    [Theory]
    [InlineData("nie json")]
    [InlineData("""{"app":"inna","version":1,"data":{}}""")]
    [InlineData("""{"app":"frank","version":99,"data":{}}""")]
    [InlineData("""{"app":"frank","version":2,"data":{"sales":[],"costs":[]}}""")]
    [InlineData("""{"app":"frank","version":2,"data":{"sales":[{"id":"1"}],"costs":[],"settings":{"formaOpodatkowania":"skala"}}}""")]
    public async Task Backup_ZlyPlik_NieZmieniaDanych(string json)
    {
        var kopie = new BackupService(Path.Combine(_katalog, "kopie"));
        using var db = Baza();
        await Wypelnij(db);
        await Assert.ThrowsAsync<BackupException>(() => kopie.Importuj(db, json));
        Assert.Equal(1, await db.Contractors.CountAsync());
    }

    [Fact]
    public async Task Backup_Automatyczny_TylkoPoZmianieLubNowymDniu()
    {
        var kopie = new BackupService(Path.Combine(_katalog, "kopie"));
        using var db = Baza();
        await Wypelnij(db);
        var teraz = JpkV7Builder.CzasPolski();
        var pierwszy = await kopie.ZapiszJesliTrzeba(db, teraz);
        Assert.NotNull(pierwszy);
        Assert.Contains(teraz.ToString("yyyy-MM-dd"), pierwszy.Nazwa);
        Assert.Null(await kopie.ZapiszJesliTrzeba(db, teraz));
        db.Contractors.Add(new Contractor { Id = "k2", Nazwa = "Nowy", Nip = "" });
        await db.SaveChangesAsync();
        Assert.NotNull(await kopie.ZapiszJesliTrzeba(db, teraz));
        Assert.NotNull(await kopie.ZapiszJesliTrzeba(db, teraz.AddDays(1)));
        Assert.Null(kopie.SciezkaPliku("../a.sqlite"));
    }

    [Fact]
    public void Backup_Rotacja_ZostawiaDzienneIMiesieczne()
    {
        var teraz = new DateTimeOffset(2026, 12, 28, 12, 0, 0, TimeSpan.FromHours(1));
        var pliki = Enumerable.Range(0, 400).SelectMany(d => new[] { "08", "16" }.Select(g =>
        {
            var data = $"{teraz.AddDays(-d):yyyy-MM-dd}T{g}:00:00";
            return (Nazwa: data, Data: data);
        })).ToList();
        var usun = BackupService.DoUsuniecia(pliki, teraz).ToHashSet();
        var zostaly = pliki.Where(p => !usun.Contains(p.Nazwa)).ToList();
        Assert.Contains(zostaly, p => p.Data == "2026-12-28T16:00:00");
        Assert.Contains(zostaly, p => p.Data == "2026-12-01T16:00:00");
        Assert.Contains(zostaly, p => p.Data == "2026-03-31T16:00:00");
        Assert.Equal(14, zostaly.Select(p => p.Data[..7]).Distinct().Count());
        Assert.InRange(zostaly.Count, 40, 70);
    }

    [Fact]
    public void JpkV7K_PierwszyMiesiacKwartalu_TylkoEwidencja()
    {
        var s = new List<JpkV7Builder.WierszS>
        {
            new("5250000000", "Acme", "1/11/2026", "2026-11-05", "2026-11-05", null,
                0, 0, 0, 0, 0, 0, 0, 1000m, 230m, 0, 0, 0),
        };
        var podmiot = new JpkV7Builder.Podmiot("5260000001", "Jan Kowalski", "a@b.pl", true, "Jan", "Kowalski", "1985-05-05", null, "1471");
        var xml = JpkV7Builder.ZbudujV7K("2026", 11, s, [], podmiot);
        Assert.DoesNotContain("<Deklaracja>", xml);
        Assert.Contains("<Ewidencja>", xml);
        Assert.Contains("<Miesiac>11</Miesiac>", xml);
        var wal = JpkV7Builder.Waliduj(xml, true, Path.Combine(AppContext.BaseDirectory, "Schemas"));
        Assert.True(wal.Ok && !wal.Pominieta, string.Join("; ", wal.Bledy.Take(5)));
    }

    [Theory]
    [InlineData(1788.29, true)]
    [InlineData(1649.82, false)]
    [InlineData(0, false)]
    public void Kedu_ChoroboweTylkoGdyOplacane(double spoleczne, bool oczekiwane) =>
        Assert.Equal(oczekiwane, ZusEndpoints.CzyChorobowe(5652m, (decimal)spoleczne));

    [Fact]
    public void Jpk_StatusBramki()
    {
        var ok = JpkGateway.CzytajStatus("""{"Code":200,"Description":"OK","Upo":"<UPO/>"}""");
        Assert.Equal((200, "<UPO/>"), (ok.Kod, ok.Upo));
        var zly = JpkGateway.CzytajStatus("""{"code":"419","description":"Błąd","upo":""}""");
        Assert.Equal(419, zly.Kod);
        Assert.Null(zly.Upo);
        Assert.Throws<JpkException>(() => JpkGateway.CzytajStatus("<html>"));
    }

    [Theory]
    [InlineData("""{"status":{"code":200,"description":"Sukces"},"ksefNumber":"5260000001-20261228-AAAAAA-BBBBBB-01"}""", 200, true)]
    [InlineData("""{"status":{"code":150,"description":"Trwa"}}""", 150, false)]
    [InlineData("""{"status":{"code":440,"description":"Duplikat","details":["x"]}}""", 440, false)]
    [InlineData("""{"status":{"code":100,"description":"Trwa 400"},"ksefNumber":null}""", 100, false)]
    public void Ksef_StatusFaktury(string json, int kod, bool maNumer)
    {
        var st = KsefClient.CzytajStatusFaktury(JsonDocument.Parse(json).RootElement);
        Assert.Equal(kod, st.Kod);
        Assert.Equal(maNumer, st.KsefNumber is not null);
    }

    [Fact]
    public void Wysylka_StatusZKoduBramki()
    {
        var w = new Wysylka();
        WysylkiEndpoints.Zastosuj(w, 120, "Trwa", null);
        Assert.Equal("wyslana", w.Status);
        WysylkiEndpoints.Zastosuj(w, 200, "OK", "<UPO/>");
        Assert.Equal("przyjeta", w.Status);
        WysylkiEndpoints.Zastosuj(w, 419, "Błąd", null);
        Assert.Equal("odrzucona", w.Status);
    }
}
