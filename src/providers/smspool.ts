
const API_BASE = 'https://api.smspool.net';

async function request(endpoint: string) {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method: 'POST'
  });

  if (!response.ok) {
    throw new Error(`SMSPool API error: ${response.status}`);
  }

  return response.json();
}

export async function getCountries() {
  return request('/country/retrieve_all');
}

export async function getRentalProducts() {
  return request('/rental/retrieve_all');
}

export async function getRentalPricing() {
  return request('/rental/retrieve_pricing');
}
