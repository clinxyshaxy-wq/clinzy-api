const API_BASE = 'https://api.smspool.net';

async function request(
  endpoint: string,
  method: 'GET' | 'POST',
  params?: Record<string, string>,
  authenticated = false
): Promise<any> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded'
  };

  if (authenticated) {
    const key = process.env.SMSPOOL_API_KEY;
    if (!key) throw new Error('SMSPOOL_API_KEY is not configured');
    headers.Authorization = `Bearer ${key}`;
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers,
    ...(method === 'POST'
      ? { body: new URLSearchParams(params) }
      : {})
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

export async function getRentalMessages(
  rentalCode: string
): Promise<unknown> {
  return request(
    '/rental/retrieve_messages',
    'POST',
    { rental_code: rentalCode },
    true
  );
}

export async function purchaseRental(
  rentalId: string,
  days: number,
  serviceId?: string
): Promise<unknown> {
  const params: Record<string, string> = {
    rental_id: rentalId,
    days: String(days)
  };

  if (serviceId) params.service_id = serviceId;

  return request('/purchase/rental', 'POST', params, true);
}
