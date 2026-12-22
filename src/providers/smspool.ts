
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

    if (!key) {
      throw new Error('SMSPOOL_API_KEY is missing in Render.');
    }

    headers.Authorization = `Bearer ${key}`;
  }

  const response = await fetch(`${API}${endpoint}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(params)
  });

  const raw = await response.text();

  let data: any;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `SMSPool invalid response at ${endpoint}: HTTP ${response.status}`
    );
  }

  if (
    !response.ok ||
    data.success === 0 ||
    data.success === false ||
    data.success === '0'
  ) {
    throw new Error(JSON.stringify({
      provider: 'SMSPool',
      endpoint,
      status: response.status,
      response: data
    }));
  }

  return data;
}

export async function getCountries(): Promise<unknown[]> {
  const response = await fetch(`${API}/country/retrieve_all`);

  if (!response.ok) {
    throw new Error(`SMSPool countries error: ${response.status}`);
  }

  return response.json();
}

export async function getRentalProducts(): Promise<any> {
  return request('/rental/retrieve_all', {
    type: '1'
  });
}

export async function getRentalPricing(): Promise<any> {
  return request('/rental/retrieve_pricing', {
    type: '1'
  });
}

export async function getRentalStock(
  productId: string,
  days: number
): Promise<any> {
  if (!productId || !Number.isInteger(days) || days < 1) {
    throw new Error('Valid rental product ID and duration are required.');
  }

  return request('/rental/stock', {
    id: productId,
    days: String(days)
  }, true);
}

export async function getRentalMessages(
  rentalCode: string
): Promise<any> {
  if (!rentalCode) {
    throw new Error('Rental code is required.');
  }

  return request(
    '/rental/retrieve_messages',
    { rental_code: rentalCode },
    true
  );
}

export const smsPoolProvider: NumberProvider = {
  id: 'smspool',

  async listCountries() {
    return getCountries();
  },

  async getBalance() {
    return request('/request/balance', {}, true);
  },

  async rentNumber(
    productId: string,
    days: number
  ): Promise<ProviderNumber> {
    throw new Error(
      'Purchases remain disabled until rental ordering is verified.'
    );
  },

  async renewNumber(
    providerNumberId: string,
    days: number
  ): Promise<void> {
    throw new Error('Rental renewal is not enabled yet.');
  },

  async releaseNumber(
    providerNumberId: string
  ): Promise<void> {
    throw new Error('Rental release is not enabled yet.');
  }
};
