using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Frank.Api.Data;

public sealed class CzekajNaBaze : DbConnectionInterceptor
{
    public static readonly CzekajNaBaze Instancja = new();

    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData)
    {
        using var c = Polecenie(connection);
        c.ExecuteNonQuery();
    }

    public override async Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken cancellationToken = default)
    {
        await using var c = Polecenie(connection);
        await c.ExecuteNonQueryAsync(cancellationToken);
    }

    private static DbCommand Polecenie(DbConnection connection)
    {
        var c = connection.CreateCommand();
        c.CommandText = "PRAGMA busy_timeout=15000;";
        return c;
    }
}
