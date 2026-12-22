
const API = 'https://rentnumber.net/api/v1';

function getApiKey(): string {
  const key = process.env.RENTNUMBER_API_KEY;

  if (!key) {
    throw new Error('RENTNUMBER_API_KEY is missing in Render.');
  }

  return key;
}

async function request(
  endpoint: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>,
  authenticated = true
): Promise<any> {
  const headers: Record<string, string> = {
    Accept: 'application/json'
  };

  if (authenticated) {
    headers['X-API-KEY'] = getApiKey();
  }

  if (body) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API}${endpoint}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  const raw = await response.text();

  let data: any;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `RentNumber HTTP ${response.status}; ` +
      `Content-Type: ${response.headers.get('content-type')}; ` +
      `Response: ${raw.slice(0, 300)}`
    );
  }

  if (!response.ok || data.success !== true) {
    throw new Error(JSON.stringify({
      provider: 'RentNumber',
      endpoint,
      status: response.status,
      response: data
    }));
  }

  return data;
}

export async function getRentNumberBalance(): Promise<any> {
  return request('/balance');
}

export async function getRentNumberServices(): Promise<any> {
  return request('/services', 'GET', undefined, false);
}

export async function getRentNumberCountries(): Promise<any> {
  return request('/countries', 'GET', undefined, false);
}

export async function getRentNumberPrices(
  serviceSlug: string,
  countryId?: number
): Promise<any> {
  if (!/^[a-z0-9-]+$/i.test(serviceSlug)) {
    throw new Error('Invalid RentNumber service.');
  }

  const query = countryId
    ? `?country_id=${encodeURIComponent(String(countryId))}`
    : '';

  return request(
    `/services/${encodeURIComponent(serviceSlug)}/prices${query}`
  );
}

export async function purchaseRentNumber(
  pricingId: number,
  maxPrice: number
): Promise<any> {
  if (
    !Number.isInteger(pricingId) ||
    pricingId < 1 ||
    !Number.isFinite(maxPrice) ||
    maxPrice <= 0
  ) {
    throw new Error('Invalid RentNumber purchase details.');
  }

  return request('/rent', 'POST', {
    pricing_id: pricingId,
    max_price: maxPrice
  });
}

export async function getRentNumberMessages(
  rentalId: string | number
): Promise<any> {
  if (!/^\d+$/.test(String(rentalId))) {
    throw new Error('Invalid RentNumber rental ID.');
  }

  return request(`/rental/${encodeURIComponent(String(rentalId))}`);
}

export async function cancelRentNumber(
  rentalId: string | number
): Promise<any> {
  if (!/^\d+$/.test(String(rentalId))) {
    throw new Error('Invalid RentNumber rental ID.');
  }

  return request(
    `/rental/${encodeURIComponent(String(rentalId))}/cancel`,
    'POST'
  );
}
