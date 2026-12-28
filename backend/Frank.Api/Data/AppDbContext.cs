using Frank.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Data;

public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<SalesInvoice> SalesInvoices => Set<SalesInvoice>();
    public DbSet<CostInvoice> CostInvoices => Set<CostInvoice>();
    public DbSet<Contractor> Contractors => Set<Contractor>();
    public DbSet<TaxpayerSettings> Settings => Set<TaxpayerSettings>();
    public DbSet<Wysylka> Wysylki => Set<Wysylka>();
    public DbSet<WpisMagazynu> Magazyn => Set<WpisMagazynu>();
    public DbSet<CertyfikatKsef> CertyfikatyKsef => Set<CertyfikatKsef>();

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder) =>
        optionsBuilder.AddInterceptors(CzekajNaBaze.Instancja);

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Wysylka>().ToTable("Wysylki").HasKey(w => w.Id);
        modelBuilder.Entity<WpisMagazynu>().ToTable("Magazyn").HasKey(m => m.Klucz);
        modelBuilder.Entity<CertyfikatKsef>().ToTable("CertyfikatyKsef").HasKey(c => c.Id);
        modelBuilder.Entity<CertyfikatKsef>().Property(c => c.Id).ValueGeneratedNever();
    }

    public static string ResolveDbPath(string? dataDir, string contentRoot)
    {
        var dir = string.IsNullOrWhiteSpace(dataDir)
            ? Path.Combine(contentRoot, "data")
            : dataDir;
        Directory.CreateDirectory(dir);
        return Path.Combine(dir, "frank.sqlite");
    }

    /// Addytywne łatki schematu dla istniejących baz (EnsureCreated nie migruje).
    /// Tylko ADD COLUMN / CREATE TABLE IF NOT EXISTS — zmiany destrukcyjne wymagają ręcznej interwencji.
    public void EnsureColumns()
    {
        PatchTable("Settings", SettingsColumns);
        foreach (var g in ExtraColumns.GroupBy(c => c.Table))
            PatchTable(g.Key, g.Select(c => (c.Name, c.Type, c.Default)).ToArray());
        // Tabele z nowych wersji (EnsureCreated nie tworzy brakujących tabel w istniejącej bazie).
        Database.ExecuteSqlRaw("""
            CREATE TABLE IF NOT EXISTS "Contractors" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_Contractors" PRIMARY KEY,
                "Nazwa" TEXT NOT NULL,
                "Nip" TEXT NOT NULL,
                "Regon" TEXT NULL,
                "Adres" TEXT NOT NULL,
                "Email" TEXT NULL,
                "Telefon" TEXT NULL,
                "Notatki" TEXT NULL,
                "Zrodlo" TEXT NOT NULL
            )
            """);
        Database.ExecuteSqlRaw("""
            CREATE TABLE IF NOT EXISTS "Wysylki" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_Wysylki" PRIMARY KEY,
                "Typ" TEXT NOT NULL,
                "Formularz" TEXT NOT NULL,
                "Okres" TEXT NOT NULL,
                "CelZlozenia" INTEGER NOT NULL,
                "Status" TEXT NOT NULL,
                "Zrodlo" TEXT NOT NULL,
                "DataWyslania" TEXT NOT NULL,
                "NumerReferencyjny" TEXT NULL,
                "SesjaRef" TEXT NULL,
                "DokumentId" TEXT NULL,
                "KodStatusu" INTEGER NULL,
                "Opis" TEXT NULL,
                "Kwota" TEXT NULL,
                "Upo" TEXT NULL,
                "Xml" TEXT NULL
            )
            """);
        Database.ExecuteSqlRaw("""
            CREATE TABLE IF NOT EXISTS "Magazyn" (
                "Klucz" TEXT NOT NULL CONSTRAINT "PK_Magazyn" PRIMARY KEY,
                "Json" TEXT NOT NULL,
                "Zmieniono" TEXT NOT NULL
            )
            """);
        Database.ExecuteSqlRaw("""
            CREATE TABLE IF NOT EXISTS "CertyfikatyKsef" (
                "Id" INTEGER NOT NULL CONSTRAINT "PK_CertyfikatyKsef" PRIMARY KEY,
                "Certyfikat" TEXT NOT NULL,
                "Klucz" TEXT NOT NULL,
                "Dodano" TEXT NOT NULL
            )
            """);
    }

    private static readonly (string Name, string Type, string Default)[] SettingsColumns =
    [
        ("FirmaNazwa", "TEXT", "''"),
        ("FirmaNip", "TEXT", "''"),
        ("FirmaRegon", "TEXT", "''"),
        ("FirmaAdres", "TEXT", "''"),
        ("FirmaEmail", "TEXT", "''"),
        ("FirmaTelefon", "TEXT", "''"),
        ("PkdJson", "TEXT", "'[]'"),
        ("KsefToken", "TEXT", "NULL"),
        ("KsefSrodowisko", "TEXT", "NULL"),
        ("KsefTokenZapisano", "TEXT", "NULL"),
        ("GusApiKey", "TEXT", "NULL"),
        ("ZusNrs", "TEXT", "NULL"),
        ("EdoreczeniaAdres", "TEXT", "NULL"),
        ("ZusKodTytulu", "TEXT", "NULL"),
        ("DataRozpoczeciaDzialalnosci", "TEXT", "NULL"),
        ("KodUrzedu", "TEXT", "NULL"),
        ("WlascicielImie", "TEXT", "NULL"),
        ("WlascicielNazwisko", "TEXT", "NULL"),
        ("WlascicielDataUrodzenia", "TEXT", "NULL"),
        ("WakacjeSkladkoweMiesiac", "TEXT", "NULL"),
        ("FirmaRachunek", "TEXT", "NULL"),
        ("FirmaBank", "TEXT", "NULL"),
        ("TerminPlatnosciDni", "INTEGER", "14"),
        ("AutoryzacjaNipLubPesel", "TEXT", "NULL"),
        ("AutoryzacjaPrzychod", "TEXT", "NULL"),
        ("AutoryzacjaPrzychodRok", "INTEGER", "NULL"),
        ("ZdrowotnaDoplataRoczna", "TEXT", "NULL"),
        ("ZdrowotnaDoplataRok", "INTEGER", "NULL"),
    ];

    private static readonly (string Table, string Name, string Type, string Default)[] ExtraColumns =
    [
        ("CostInvoices", "NieodliczalnyArt23", "INTEGER", "0"),
        ("CostInvoices", "KsefId", "TEXT", "NULL"),
        ("SalesInvoices", "Waluta", "TEXT", "NULL"),
        ("SalesInvoices", "KursNbp", "TEXT", "NULL"),
        ("SalesInvoices", "Mpp", "INTEGER", "0"),
        ("SalesInvoices", "RachunekBankowy", "TEXT", "NULL"),
        ("SalesInvoices", "BialaListaSprawdzona", "TEXT", "NULL"),
        ("SalesInvoices", "Rodzaj", "TEXT", "'sprzedazy'"),
        ("SalesInvoices", "KorygujeNumer", "TEXT", "NULL"),
        ("SalesInvoices", "Zal15", "INTEGER", "0"),
        ("SalesInvoices", "TrybKsef", "TEXT", "NULL"),
    ];

    private void PatchTable(string table, (string Name, string Type, string Default)[] cols)
    {
        HashSet<string> existing;
        try { existing = ColumnsOf(table); } catch { return; }
        foreach (var (name, type, dflt) in cols)
        {
            if (existing.Contains(name)) continue;
            var notNull = dflt == "NULL" ? "" : "NOT NULL";
            // Nazwy kolumn z zamkniętej listy stałych — nie z inputu użytkownika.
#pragma warning disable EF1002
            Database.ExecuteSqlRaw(
                $"ALTER TABLE \"{table}\" ADD COLUMN \"{name}\" {type} {notNull} DEFAULT {dflt}".Trim());
#pragma warning restore EF1002
        }
    }

    private HashSet<string> ColumnsOf(string table)
    {
        using var cmd = Database.GetDbConnection().CreateCommand();
        cmd.CommandText = $"SELECT name FROM pragma_table_info('{table}')";
        if (cmd.Connection is null) return [];
        var wasClosed = cmd.Connection.State == System.Data.ConnectionState.Closed;
        if (wasClosed) cmd.Connection.Open();
        try
        {
            using var r = cmd.ExecuteReader();
            var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            while (r.Read()) set.Add(r.GetString(0));
            return set;
        }
        finally
        {
            if (wasClosed) cmd.Connection.Close();
        }
    }

    public void EnsureSeeded()
    {
        Database.EnsureCreated();
        Database.ExecuteSqlRaw("PRAGMA journal_mode=DELETE;");
        EnsureColumns();
        if (!Settings.Any())
            Settings.Add(new TaxpayerSettings());
        SaveChanges();
    }
}
