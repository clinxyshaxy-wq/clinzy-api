
const API = 'https://berealsms.com/api/public/reseller';

function getApiKey(): string {
  const key = process.env.BEREAL_API_KEY
    ?.trim()
    .replace(/^["']|["']$/g, '');

  if (!key) {
    throw new Error('BEREAL_API_KEY is missing in Render.');
  }

  if (!key.startsWith('iss_live_')) {
    throw new Error('BEREAL_API_KEY has an invalid format.');
  }

  return key;
}

async function request(
  endpoint: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>
): Promise<any> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${getApiKey()}`
  };

  if (body) {
    headers['Content-Type'] = 'application/json';
  }

  // Catalogue requests: 12 seconds.
  // Purchases: 30 seconds to allow the supplier more time.
  const timeoutMs = method === 'POST' ? 30_000 : 12_000;

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;

    try {
      response = await fetch(`${API}${endpoint}`, {
        method,
        headers,
        signal: controller.signal,
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch (error: any) {
      if (controller.signal.aborted) {
        throw new Error(
          `BeReal SMS request timed out after ${timeoutMs / 1000} seconds. Endpoint: ${endpoint}`
        );
      }

      throw new Error(
        `BeReal SMS connection failed: ${error?.message || 'Unknown network error'}`
      );
    }

    const raw = await response.text();

    let data: any;

    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(
        `BeReal SMS HTTP ${response.status}; ` +
        `Content-Type: ${response.headers.get('content-type')}; ` +
        `Response: ${raw.slice(0, 300)}`
      );
    }

    if (
      !response.ok ||
      data?.success === false ||
      data?.ok === false
    ) {
      throw new Error(JSON.stringify({
        provider: 'BeReal SMS',
        endpoint,
        status: response.status,
        response: data
      }));
    }

    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function validateServer(server: string): string {
  const value = String(server).toLowerCase();

  if (!/^[a-h]$/.test(value)) {
    throw new Error('Invalid BeReal server.');
  }

  return value;
}

export async function getBeRealBalance(): Promise<any> {
  return request('/balance');
}

export async function getBeRealServers(): Promise<any> {
  return request('/servers');
}

export async function getBeRealCountries(
  server: string
): Promise<any> {
  const selectedServer = validateServer(server);

  return request(`/servers/${selectedServer}/countries`);
}

export async function getBeRealServices(
  server: string,
  country: string
): Promise<any> {
  const selectedServer = validateServer(server);

  if (!/^[a-z0-9_-]+$/i.test(country)) {
    throw new Error('Invalid BeReal country.');
  }

  return request(
    `/servers/${selectedServer}/services?country=${encodeURIComponent(country)}`
  );
}

export async function purchaseBeRealNumber(
  server: string,
  service: string,
  country: string,
  operator = 'any'
): Promise<any> {
  const selectedServer = validateServer(server);

  if (
    !/^[a-z0-9_-]+$/i.test(service) ||
    !/^[a-z0-9_-]+$/i.test(country) ||
    !/^[a-z0-9_-]+$/i.test(operator)
  ) {
    throw new Error('Invalid BeReal purchase details.');
  }

  return request('/orders', 'POST', {
    server: selectedServer,
    service,
    country,
    operator
  });
}

export async function getBeRealOrder(
  orderId: string | number
): Promise<any> {
  const id = String(orderId);

  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error('Invalid BeReal order ID.');
  }

  return request(`/orders/${encodeURIComponent(id)}`);
}

export async function getBeRealOrders(): Promise<any> {
  return request('/orders');
}

export async function cancelBeRealOrder(
  orderId: string | number
): Promise<any> {
  const id = String(orderId);

  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error('Invalid BeReal order ID.');
  }

  return request(
    `/orders/${encodeURIComponent(id)}/cancel`,
    'POST'
  );
}
