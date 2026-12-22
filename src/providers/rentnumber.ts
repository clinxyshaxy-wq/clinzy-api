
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
  body?: Record<string, unknown>
): Promise<any> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-API-KEY': getApiKey()
  };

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
      `RentNumber returned invalid JSON. HTTP ${response.status}`
    );
  }

  if (!response.ok || data.success !== true) {
    throw new Error(JSON.stringify({
      provider: 'RentNumber',
      status: response.status,
      response: data
    }));
  }

  return data;
}

// Check RentNumber wallet balance
export async function getRentNumberBalance(): Promise<any> {
  return request('/balance');
}

// List supported services
export async function getRentNumberServices(): Promise<any> {
  return request('/services');
}

// List supported countries
export async function getRentNumberCountries(): Promise<any> {
  return request('/countries');
}

// Get live prices and stock for a service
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

// Purchase a temporary number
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

// Retrieve number status and incoming SMS
export async function getRentNumberMessages(
  rentalId: string | number
): Promise<any> {
  if (!/^\d+$/.test(String(rentalId))) {
    throw new Error('Invalid RentNumber rental ID.');
  }

  return request(`/rental/${encodeURIComponent(String(rentalId))}`);
}

// Cancel an eligible rental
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
