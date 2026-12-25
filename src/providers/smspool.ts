
import type {
  NumberProvider,
  ProviderNumber
} from './types';

const API = 'https://api.smspool.net';

function getApiKey(): string {
  const key = process.env.SMSPOOL_API_KEY
    ?.trim()
    .replace(/^["']|["']$/g, '');

  if (!key) {
    throw new Error('SMSPOOL_API_KEY is missing in Render.');
  }

  return key;
}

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
    headers.Authorization = `Bearer ${getApiKey()}`;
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
    data?.success === 0 ||
    data?.success === false ||
    data?.success === '0'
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

function parseRentalPricing(pricing: any): Record<string, number> {
  if (!pricing) return {};

  let parsed = pricing;

  if (typeof pricing === 'string') {
    try {
      parsed = JSON.parse(pricing);
    } catch {
      return {};
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const result: Record<string, number> = {};

  for (const [duration, price] of Object.entries(parsed)) {
    const days = Number(duration);
    const amount = Number(price);

    if (
      Number.isInteger(days) &&
      days > 0 &&
      Number.isFinite(amount) &&
      amount > 0
    ) {
      result[String(days)] = amount;
    }
  }

  return result;
}

function normalizeRentalProducts(result: any): any[] {
  const source = result?.data ?? result?.rentals ?? result;

  let entries: Array<[string, any]> = [];

  if (Array.isArray(source)) {
    entries = source.map((item: any, index: number) => [
      String(item?.id ?? item?.product_id ?? item?.productId ?? index),
      item
    ]);
  } else if (source && typeof source === 'object') {
    entries = Object.entries(source);
  }

  return entries
    .filter(([, product]) => product && typeof product === 'object')
    .map(([id, product]) => {
      const pricing = parseRentalPricing(product.pricing);

      return {
        ...product,
        id: String(product.id ?? product.product_id ?? product.productId ?? id),
        name: product.name ?? product.title ?? product.product_name ?? id,
        pricing,
        availableDurations: Object.keys(pricing)
          .map(Number)
          .sort((a, b) => a - b)
      };
    });
}

export async function getCountries(): Promise<unknown[]> {
  const response = await fetch(`${API}/country/retrieve_all`, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`SMSPool countries error: ${response.status}`);
  }

  return response.json();
}

export async function getRentalProducts(): Promise<any> {
  const result = await request('/rental/retrieve_all', {
    type: '1'
  });

  const products = normalizeRentalProducts(result);

  return {
    success: 1,
    data: products
  };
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

export async function purchaseRental(
  productId: string,
  days: number,
  serviceId?: string
): Promise<any> {
  if (!productId || !Number.isInteger(days) || days < 1) {
    throw new Error('Valid rental product ID and duration are required.');
  }

  const params: Record<string, string> = {
    id: productId,
    days: String(days)
  };

  if (serviceId) {
    params.service_id = serviceId;
  }

  const result = await request(
    '/purchase/rental',
    params,
    true
  );

  if (
    result.success !== 1 ||
    !result.phonenumber ||
    !result.rental_code
  ) {
    throw new Error('SMSPool returned an incomplete rental order response.');
  }

  return result;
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
    _productId: string,
    _days: number
  ): Promise<ProviderNumber> {
    throw new Error(
      'Customer purchases must use the secure rental quote flow.'
    );
  },

  async renewNumber(
    _providerNumberId: string,
    _days: number
  ): Promise<void> {
    throw new Error('Rental renewal is not enabled yet.');
  },

  async releaseNumber(
    _providerNumberId: string
  ): Promise<void> {
    throw new Error('Rental release is not enabled yet.');
  }
};
