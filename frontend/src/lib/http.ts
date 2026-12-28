export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = '',
  ) {
    super(message);
  }
}

export async function req<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`/api${path}`, {
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      ...init,
    });
    if (!res.ok) {
      let message = '';
      let code = '';
      try {
        const j = (await res.json()) as { message?: unknown; code?: unknown };
        if (typeof j?.message === 'string') message = j.message.trim();
        if (typeof j?.code === 'string') code = j.code;
      } catch {
        message = '';
      }
      throw new ApiError(res.status, message || `Serwer zwrócił błąd (HTTP ${res.status}).`, code);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

export const body = (v: unknown): RequestInit => ({ body: JSON.stringify(v) });

export function bladApi(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof DOMException && e.name === 'AbortError') return 'Serwer nie odpowiedział na czas.';
  if (e instanceof TypeError) return 'Brak połączenia z serwerem Franka.';
  return e instanceof Error ? e.message : 'Nieznany błąd';
}

export function pobierzPlik(nazwa: string, tresc: string, typ = 'application/xml;charset=utf-8'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([tresc], { type: typ }));
  a.download = nazwa;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
