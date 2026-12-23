
const BASE_URL = 'https://sociosms.com/api/public/v1';

function getApiKey(): string {
  const key = process.env.SOCIOSMS_API_KEY;

  if (!key) {
    throw new Error('SOCIOSMS_API_KEY is missing in Render.');
  }

  return key;
}

async function request(
  endpoint: string,
  method = 'GET',
  body?: unknown
): Promise<any> {
  const response = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${getApiKey()}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {})
  });

  const raw = await response.text();

  let data: any;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `SocioSMS returned HTTP ${response.status}: ${raw.slice(0, 300)}`
    );
  }

  if (!response.ok) {
    throw new Error(JSON.stringify({
      provider: 'SocioSMS',
      status: response.status,
      response: data
    }));
  }

  return data;
}

// Check SocioSMS supplier wallet balance
export async function getSocioWallet() {
  return request('/wallet');
}

// Get recent supplier transactions
export async function getSocioTransactions(limit = 20) {
  return request(`/transactions?limit=${limit}`);
}

export async function getSocioServices() {
  return request('/services');
}

export async function getSocioCountries(service: string) {
  return request(
    `/countries?service=${encodeURIComponent(service)}`
  );
}

export async function getSocioPrices(
  service: string,
  country: string
) {
  return request(
    `/prices?service=${encodeURIComponent(service)}&country=${encodeURIComponent(country)}`
  );
}

export async function purchaseSocioNumber(
  service: string,
  country: string,
  server?: string,
  maxPriceNgn?: number
) {
  return request('/rentals', 'POST', {
    service,
    country,
    ...(server ? { server } : {}),
    ...(maxPriceNgn !== undefined
      ? { max_price_ngn: maxPriceNgn }
      : {})
  });
}

export async function getSocioRental(rentalId: string) {
  return request(
    `/rentals/${encodeURIComponent(rentalId)}`
  );
}

export async function cancelSocioRental(rentalId: string) {
  return request(
    `/rentals/${encodeURIComponent(rentalId)}/cancel`,
    'POST'
  );
}

export async function finishSocioRental(rentalId: string) {
  return request(
    `/rentals/${encodeURIComponent(rentalId)}/finish`,
    'POST'
  );
}
