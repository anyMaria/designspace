export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(data), { ...init, headers });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, 'bad_json');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new ApiError(400, 'bad_json');
  return body as Record<string, unknown>;
}

export function str(value: unknown, code: string, max = 500): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    throw new ApiError(400, code);
  return value;
}

export function optStr(value: unknown, max = 500): string | null {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null;
}

export function int(value: unknown, code: string): number {
  const n = typeof value === 'string' && value !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new ApiError(400, code);
  return n;
}
