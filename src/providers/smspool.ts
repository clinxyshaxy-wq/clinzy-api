const API_BASE = 'https://api.smspool.net';

async function request(
  endpoint: string,
  method: 'GET' | 'POST'
): Promise<unknown> {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    ...(method === 'POST' ? { body: new URLSearchParams() } : {})
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(`SMSPool error: ${response.status}`);
  }

  return result;
}

export async function getCountries(): Promise<unknown> {
  return request('/country/retrieve_all', 'GET');
}

export async function getRentalProducts(): Promise<unknown> {
  return request('/rental/retrieve_all', 'POST');
}

export async function getRentalPricing(): Promise<unknown> {
  return request('/rental/retrieve_pricing', 'POST');
}
