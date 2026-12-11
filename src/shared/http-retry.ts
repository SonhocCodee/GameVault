const READ_RETRY_DELAYS_MS = [500, 1_500];

export class HttpStatusError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function isTransientStatus(status: number): boolean {
  return [408, 500, 502, 503, 504].includes(status) || (status >= 520 && status <= 524);
}

export function isTransientRequestError(error: unknown): boolean {
  if (error instanceof HttpStatusError) return isTransientStatus(error.status);
  return error instanceof Error &&
    /^(Failed to fetch|fetch failed|Load failed|NetworkError when attempting to fetch resource\.?)$|net::ERR_(?:FAILED|INTERNET_DISCONNECTED|NETWORK_CHANGED|NAME_NOT_RESOLVED|CONNECTION_(?:CLOSED|RESET|REFUSED|TIMED_OUT)|TIMED_OUT|ADDRESS_UNREACHABLE)\b/i.test(error.message);
}

export async function retryTransientRead(send: () => Promise<Response>): Promise<Response> {
  for (const delay of READ_RETRY_DELAYS_MS) {
    try {
      const response = await send();
      if (!isTransientStatus(response.status)) return response;
      void response.body?.cancel().catch(() => {});
    } catch (error) {
      if (!isTransientRequestError(error)) throw error;
    }
    await new Promise<void>(resolve => setTimeout(resolve, delay));
  }
  return send();
}
