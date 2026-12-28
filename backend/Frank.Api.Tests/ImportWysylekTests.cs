using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Tests;

public sealed class ImportWysylekTests : IDisposable
{
    private readonly string _katalog = Path.Combine(Path.GetTempPath(), "frank-import-" + Guid.NewGuid().ToString("N"));

    public ImportWysylekTests() => Directory.CreateDirectory(_katalog);

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        Directory.Delete(_katalog, true);
    }

    private AppDbContext Baza()
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite($"Data Source={Path.Combine(_katalog, "a.sqlite")}").Options);
        db.Database.EnsureCreated();
        return db;
    }

    private static ImportWpis Jpk(string okres = "2026-10", string? numer = "ref-1", int cel = 1, string status = "przyjeta",
        string? data = "2026-11-19", string formularz = "JPK_V7K", string? upo = null, string? xml = null) =>
        new("jpk", formularz, okres, status, data, numer, cel, 200, "Wygenerowano UPO.", null, upo, xml);

    private async Task<ImportWynik> Import(params ImportWpis[] wpisy)
    {
        using var db = Baza();
        return await ImportWysylek.Importuj(db, "ifirma", wpisy, false);
    }

    private async Task Dodaj(Wysylka w)
    {
        using var db = Baza();
        db.Wysylki.Add(w);
        await db.SaveChangesAsync();
    }

    private async Task<List<Wysylka>> Wpisy()
    {
        using var db = Baza();
        return await db.Wysylki.AsNoTracking().ToListAsync();
    }

    [Fact]
    public async Task DrugiImport_NiczegoNieDubluje()
    {
        ImportWpis[] lista =
        [
            Jpk(), Jpk(numer: "ref-2", cel: 2), Jpk("2026-11", null),
            new("zus", "ZUS DRA", "2026-10", "przyjeta", "2026-11-19", "PW-1"),
            new("pit", "PIT-28", "2025", "przyjeta", "2026-04-20", "pit-1"),
        ];
        var pierwszy = await Import(lista);
        var drugi = await Import(lista);
        Assert.Equal((5, 0, 0, 0), (pierwszy.Dodane, pierwszy.Uzupelnione, pierwszy.BezZmian, pierwszy.Konflikty));
        Assert.Equal((0, 0, 5, 0), (drugi.Dodane, drugi.Uzupelnione, drugi.BezZmian, drugi.Konflikty));
        var wpisy = await Wpisy();
        Assert.Equal(5, wpisy.Count);
        Assert.All(wpisy, w => Assert.Equal("ifirma", w.Zrodlo));
    }

    [Fact]
    public async Task PowtorzoneWpisyWJednymImporcie_DajaJeden()
    {
        var wynik = await Import(Jpk(), Jpk(numer: "REF-1"));
        Assert.Equal((1, 1), (wynik.Dodane, wynik.BezZmian));
        Assert.Single(await Wpisy());
    }

    [Fact]
    public async Task Podglad_NiczegoNieZapisuje()
    {
        await Dodaj(new Wysylka { Typ = "jpk", Formularz = "JPK_V7K", Okres = "2026-10", Zrodlo = "recznie" });
        using (var db = Baza())
        {
            var wynik = await ImportWysylek.Importuj(db, "ifirma", [Jpk(), Jpk("2026-09", "ref-9")], true);
            Assert.Equal((1, 1), (wynik.Dodane, wynik.Uzupelnione));
            await db.SaveChangesAsync();
        }
        Assert.Equal("recznie", Assert.Single(await Wpisy()).Zrodlo);
    }

    [Fact]
    public async Task KolejnyImport_UzupelniaUpoIXml()
    {
        await Import(Jpk());
        var wynik = await Import(Jpk(upo: "<UPO/>", xml: "\uFEFF<JPK/>"));
        Assert.Equal(1, wynik.Uzupelnione);
        await Import(Jpk());
        var w = Assert.Single(await Wpisy());
        Assert.Equal(("<UPO/>", "<JPK/>"), (w.Upo, w.Xml));
    }

    [Fact]
    public async Task WpisReczny_PrzejmujeDaneZIfirma()
    {
        await Dodaj(new Wysylka
        {
            Id = "r", Typ = "jpk", Formularz = "JPK_V7K", Okres = "2026-10", Zrodlo = "recznie",
            DataWyslania = "2026-12-28", Opis = "Oznaczone ręcznie jako wysłane.",
        });
        Assert.Equal(1, (await Import(Jpk())).Uzupelnione);
        var w = Assert.Single(await Wpisy());
        Assert.Equal(("r", "ifirma", "przyjeta", "2026-11-19", "ref-1", "Wygenerowano UPO."),
            (w.Id, w.Zrodlo, w.Status, w.DataWyslania, w.NumerReferencyjny, w.Opis));
    }

    [Fact]
    public async Task PlikPrzygotowanyWeFranku_NieUdajeWyslanego()
    {
        await Dodaj(new Wysylka
        {
            Typ = "zus", Formularz = "ZUS DRA", Okres = "2026-11", Status = "przygotowana",
            DataWyslania = "2026-12-10T10:00:00+01:00", Xml = "<KEDU/>", Kwota = 10m,
        });
        await Import(new ImportWpis("zus", "ZUS DRA", "2026-11", "przyjeta", "2026-12-21", "PW-1"));
        var w = Assert.Single(await Wpisy());
        Assert.Equal(("ifirma", "przyjeta", "2026-12-21"), (w.Zrodlo, w.Status, w.DataWyslania));
        Assert.Null(w.Xml);
        Assert.Null(w.Kwota);
    }

    [Fact]
    public async Task WysylkaZFranka_JestNietykalna()
    {
        await Dodaj(new Wysylka
        {
            Typ = "jpk", Formularz = "JPK_V7K", Okres = "2026-10", Status = "przyjeta",
            NumerReferencyjny = "frank-1", DataWyslania = "2026-11-20T10:00:00+01:00",
        });
        var wynik = await Import(Jpk(numer: "frank-1"), Jpk(numer: "inny"));
        Assert.Equal((0, 1, 1), (wynik.Dodane, wynik.BezZmian, wynik.Konflikty));
        Assert.Equal("frank", Assert.Single(await Wpisy()).Zrodlo);
    }

    [Fact]
    public async Task Odrzucona_NieJestWyslanaINieBlokujePrzyjetej()
    {
        var wynik = await Import(
            Jpk(numer: "zla", status: "odrzucona"), Jpk(numer: "dobra"));
        Assert.Equal(2, wynik.Dodane);
        Assert.Equal(["odrzucona", "przyjeta"], (await Wpisy()).Select(w => w.Status).Order());
    }

    [Fact]
    public async Task RozneFormularzeIDwaZlozeniaZaTenSamMiesiac_Zostaja()
    {
        var wynik = await Import(
            Jpk("2020-03", "a", formularz: "JPK_VAT", data: "2020-04-27"),
            Jpk("2020-03", "b", formularz: "JPK_VAT", data: "2020-05-15"),
            Jpk("2020-03", "c", formularz: "VAT-7K", data: "2020-04-25"));
        Assert.Equal((3, 0), (wynik.Dodane, wynik.Konflikty));
    }

    [Fact]
    public async Task BledneDane_NiczegoNieZapisuja()
    {
        ImportWpis[] zle =
        [
            Jpk(okres: "2026-13"), Jpk(okres: "2026"), Jpk(status: "przygotowana"), Jpk(cel: 3),
            Jpk(data: "28-12-2026"), Jpk(data: "2026-02-31"), Jpk(data: "2999-01-01"),
            Jpk(data: null, numer: null), Jpk(upo: "%PDF-1.4"), Jpk(formularz: " "),
            new("ksef", "FA(3)", "2026-10", "przyjeta", "2026-11-19", "x"),
        ];
        foreach (var w in zle)
            await Assert.ThrowsAsync<ImportException>(() => Import(Jpk(numer: "ok"), w));
        await Assert.ThrowsAsync<ImportException>(() => Import());
        using (var db = Baza())
            await Assert.ThrowsAsync<ImportException>(() => ImportWysylek.Importuj(db, "frank", [Jpk()], false));
        Assert.Empty(await Wpisy());
    }
}
