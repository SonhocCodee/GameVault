export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Image-Kind, X-Game-Key, X-Cover-Type, X-Game-Title, X-Steam-Id',
  'Access-Control-Max-Age': '86400',
};

export function jsonResponse(data: unknown, status = 200, extraHeaders: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

export function errorResponse(message: string, status = 400, extraHeaders: HeadersInit = {}): Response {
  return jsonResponse({ error: message }, status, extraHeaders);
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
  }
}

export class StorageCapacityError extends Error {
  constructor() {
    super('Image storage capacity reached');
  }
}

export async function readBoundedBody(message: Request | Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(message.headers.get('Content-Length')) > maxBytes) {
    throw new PayloadTooLargeError();
  }
  if (!message.body) return new Uint8Array();

  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const bytes = await readBoundedBody(request, maxBytes);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
