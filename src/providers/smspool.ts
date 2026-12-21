import type {
  NumberProvider,
  ProviderNumber
} from './types';

const API = 'https://api.smspool.net';

async function request(
  endpoint: string,
  params: Record<string, string> = {},
  authenticated = false
): Promise<any> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded'
  };

  if (authenticated) {
    const key = process.env.SMSPOOL_API_KEY;
    if (!key) throw new Error('SMSPOOL_API_KEY missing');
    headers.Authorization = `Bearer ${key}`;
  }

  const response = await fetch(`${API}${endpoint}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(params)
  });

  const data = await response.json();

  if (!response.ok || data.success === 0) {
    throw new Error(data.message || `SMSPool error ${response.status}`);
  }

  return data;
}

export async function getCountries() {
  const response = await fetch(`${API}/country/retrieve_all`);
  if (!response.ok) throw new Error('Could not load countries');
  return response.json();
}

export async function getRentalProducts() {
  return request('/rental/retrieve_all');
}

export async function getRentalPricing() {
  return request('/rental/retrieve_pricing');
}

export async function getRentalMessages(rentalCode: string) {
  return request(
    '/rental/retrieve_messages',
    { rental_code: rentalCode },
    true
  );
}

export const smsPoolProvider: NumberProvider = {
  id: 'smspool',

  async listCountries() {
    return getCountries() as Promise<unknown[]>;
  },

  async getBalance() {
    return request('/request/balance', {}, true);
  },

  async rentNumber(productId: string, days: number) {
    throw new Error(
      'Rental purchase adapter needs verified product mapping before orders are enabled.'
    );
  },

  async renewNumber(providerNumberId: string, days: number) {
    throw new Error('Rental renewal adapter not enabled yet.');
  },

  async releaseNumber(providerNumberId: string) {
    throw new Error('Rental release adapter not enabled yet.');
  }
};
