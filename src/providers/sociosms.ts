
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
    if (!response.ok) {
      throw new Error(JSON.stringify({
        provider: 'SocioSMS',
        status: response.status,
        response: raw.slice(0, 500)
      }));
    }

    throw new Error(
      `SocioSMS returned an invalid JSON response (HTTP ${response.status}).`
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

// Get available services
export async function getSocioServices() {
  return request('/services');
}

// Get available countries
export async function getSocioCountries(service: string) {
  return request(
    `/countries?service=${encodeURIComponent(service)}`
  );
}

// Get available prices
export async function getSocioPrices(
  service: string,
  country: string
) {
  return request(
    `/prices?service=${encodeURIComponent(service)}&country=${encodeURIComponent(country)}`
  );
}

// Purchase temporary OTP number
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

// Get rental details and incoming SMS
export async function getSocioRental(rentalId: string) {
  return request(
    `/rentals/${encodeURIComponent(rentalId)}`
  );
}

// Cancel temporary OTP number
export async function cancelSocioRental(rentalId: string) {
  return request(
    `/rentals/${encodeURIComponent(rentalId)}/cancel`,
    'POST'
  );
}

// Finish temporary OTP number
export async function finishSocioRental(rentalId: string) {
  return request(
    `/rentals/${encodeURIComponent(rentalId)}/finish`,
    'POST'
  );
}
