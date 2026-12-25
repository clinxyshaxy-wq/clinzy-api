const result = await cancelBeRealOrder(String(rental.providerOrderId));
const order = result?.order || result?.data?.order || result?.data || {};

const providerStatus = String(
  order?.status || result?.status || ''
);

const refundedCents = Number(
  order?.refunded_cents ??
  result?.refunded_cents ??
  result?.data?.refunded_cents ??
  0
);

const providerRefundConfirmed =
  providerStatus.toLowerCase() === 'cancelled' &&
  Number.isFinite(refundedCents) &&
  refundedCents > 0;

let berealServers = [];
let berealCountries = [];
let berealServices = [];

let berealSelectedServer = '';
let berealSelectedCountry = '';
let berealSelectedService = null;
let berealPurchaseBusy = false;

function berealOptionValue(item) {
  if (typeof item === 'string' || typeof item === 'number') {
    return String(item);
  }

  return String(
    item?.id ??
    item?.server ??
    item?.country_id ??
    item?.country ??
    item?.code ??
    item?.service ??
    item?.value ??
    ''
  );
}

function berealOptionName(item) {
  if (typeof item === 'string' || typeof item === 'number') {
    return String(item);
  }

  return String(
    item?.name ??
    item?.country_name ??
    item?.server_name ??
    item?.title ??
    item?.service ??
    berealOptionValue(item)
  );
}

function berealSetOptions(element, items, placeholder) {
  if (!element) return;

  element.innerHTML = '';

  const first = document.createElement('option');
  first.value = '';
  first.textContent = placeholder;
  element.appendChild(first);

  items.forEach(item => {
    const option = document.createElement('option');
    option.value = berealOptionValue(item);
    option.textContent = berealOptionName(item);

    if (option.value) element.appendChild(option);
  });
}

function berealStatus(message) {
  if ($('socioStatus')) $('socioStatus').textContent = message;
}

function berealResult(message) {
  if ($('socioResult')) $('socioResult').textContent = message;
}

function berealResetSelection() {
  berealSelectedCountry = '';
  berealSelectedService = null;
  berealCountries = [];
  berealServices = [];

  berealSetOptions($('socioCountry'), [], 'Select a server first');
  berealSetOptions($('socioPrice'), [], 'Select a country first');

  $('socioCountry').disabled = true;
  $('socioPrice').disabled = true;
  $('socioBuy').disabled = true;

  $('socioPriceInfo').textContent =
    'Select a server to begin.';
}

function berealIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return 'bereal_' + Date.now() + '_' +
    Math.random().toString(36).slice(2, 15);
}

// LOAD SERVERS
async function loadBeRealServers() {
  const select = $('socioService');
  if (!select) return;

  select.disabled = true;
  select.innerHTML = '<option value="">Loading servers...</option>';

  berealResetSelection();

  try {
    const data = await api('/v1/rentals/bereal/servers');

    if (!data.success || !Array.isArray(data.servers)) {
      throw new Error('Invalid server response.');
    }

    berealServers = data.servers;

    berealSetOptions(select, berealServers, 'Choose a server');
    select.disabled = false;

    berealStatus('BeReal servers loaded.');

  } catch (error) {
    console.error('BEREAL SERVERS:', error);
    select.innerHTML = '<option value="">Unable to load servers</option>';
    berealStatus(error.message || 'Could not load servers.');
  }
}

// LOAD COUNTRIES
async function loadBeRealCountries() {
  const select = $('socioCountry');

  if (!berealSelectedServer || !select) return;

  select.disabled = true;
  select.innerHTML = '<option value="">Loading countries...</option>';

  try {
    const data = await api(
      '/v1/rentals/bereal/countries?server=' +
      encodeURIComponent(berealSelectedServer)
    );

    if (!data.success || !Array.isArray(data.countries)) {
      throw new Error('Invalid country response.');
    }

    berealCountries = data.countries;

    if (berealSelectedServer === 'a' && !berealCountries.length) {
      berealSetOptions(
        select,
        [{ id: 'all', name: 'All countries' }],
        'Choose a country'
      );
    } else {
      berealSetOptions(select, berealCountries, 'Choose a country');
    }

    select.disabled = false;
    berealStatus('Choose your country.');

  } catch (error) {
    console.error('BEREAL COUNTRIES:', error);
    select.innerHTML = '<option value="">Unable to load countries</option>';
    berealStatus(error.message || 'Could not load countries.');
  }
}

// LOAD SERVICES AND PRICES
async function loadBeRealServices() {
  const select = $('socioPrice');

  if (!berealSelectedServer || !berealSelectedCountry || !select) return;

  select.disabled = true;
  select.innerHTML = '<option value="">Loading services...</option>';

  try {
    const url =
      '/v1/rentals/bereal/services?server=' +
      encodeURIComponent(berealSelectedServer) +
      '&country=' +
      encodeURIComponent(berealSelectedCountry);

    const data = await api(url);

    if (!data.success || !Array.isArray(data.services)) {
      throw new Error('Invalid services response.');
    }

    berealServices = data.services;

    select.innerHTML = '';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a service';
    select.appendChild(placeholder);

    berealServices.forEach(service => {
      const option = document.createElement('option');
      option.value = String(service.service || service.id || '');

      const price = Number(service.customer_price_naira);
      const stock = service.stock;

      option.textContent =
        `${service.name || service.service} — ` +
        `${Number.isFinite(price) ? '₦' + price.toLocaleString('en-NG') : 'Price unavailable'} — ` +
        `${stock === null ? 'Stock unknown' : stock + ' available'}`;

      select.appendChild(option);
    });

    select.disabled = false;

    $('socioPriceInfo').textContent = berealServices.length
      ? 'Select a service to view its price and stock.'
      : 'No services currently available.';

    berealStatus(
      berealServices.length ? 'Services loaded.' : 'No services available.'
    );

  } catch (error) {
    console.error('BEREAL SERVICES:', error);
    select.innerHTML = '<option value="">Unable to load services</option>';
    $('socioPriceInfo').textContent = 'Could not retrieve live prices.';
    berealStatus(error.message || 'Could not load services.');
  }
}

// SELECT SERVER
$('socioService')?.addEventListener('change', async () => {
  berealSelectedServer = $('socioService').value;
  berealSelectedCountry = '';
  berealSelectedService = null;
  berealServices = [];

  berealSetOptions($('socioCountry'), [], 'Loading countries...');
  berealSetOptions($('socioPrice'), [], 'Select a country first');

  $('socioCountry').disabled = true;
  $('socioPrice').disabled = true;
  $('socioBuy').disabled = true;

  $('socioPriceInfo').textContent = 'Loading countries...';
  berealStatus('');
  berealResult('');

  if (berealSelectedServer) await loadBeRealCountries();
});

// SELECT COUNTRY
$('socioCountry')?.addEventListener('change', async () => {
  berealSelectedCountry = $('socioCountry').value;
  berealSelectedService = null;
  berealServices = [];

  berealSetOptions($('socioPrice'), [], 'Loading services...');
  $('socioPrice').disabled = true;
  $('socioBuy').disabled = true;

  $('socioPriceInfo').textContent = 'Loading live prices and stock...';
  berealStatus('');
  berealResult('');

  if (berealSelectedCountry) await loadBeRealServices();
});

// SELECT SERVICE
$('socioPrice')?.addEventListener('change', () => {
  const selectedId = $('socioPrice').value;

  berealSelectedService = berealServices.find(item =>
    String(item.service || item.id) === selectedId
  ) || null;

  if (!berealSelectedService) {
    $('socioBuy').disabled = true;
    $('socioPriceInfo').textContent = 'Select a service.';
    return;
  }

  const price = Number(berealSelectedService.customer_price_naira);
  const stock = berealSelectedService.stock;

  $('socioPriceInfo').textContent =
    `Price: ₦${price.toLocaleString('en-NG')} | ` +
    `Stock: ${stock === null ? 'Unknown' : stock} | ` +
    `Markup: ${berealSelectedService.markup_percent ?? 20}%`;

  $('socioBuy').disabled =
    !Number.isFinite(price) ||
    price <= 0 ||
    stock === 0;

  berealStatus('');
  berealResult('');
});

// PURCHASE NUMBER
$('socioBuy')?.addEventListener('click', async () => {
  if (
    berealPurchaseBusy ||
    !berealSelectedServer ||
    !berealSelectedCountry ||
    !berealSelectedService
  ) return;

  berealPurchaseBusy = true;

  const button = $('socioBuy');
  button.disabled = true;
  button.textContent = 'PROCESSING...';

  berealStatus('Processing your purchase...');
  berealResult('');

  try {
    const data = await api('/v1/rentals/bereal/purchase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        server: berealSelectedServer,
        country: berealSelectedCountry,
        service: String(
          berealSelectedService.service ||
          berealSelectedService.id
        ),
        operator: 'any',
        idempotencyKey: berealIdempotencyKey()
      })
    });

    if (data.status === 'pending_review') {
      berealStatus(
        'Purchase is being reviewed. Do not submit another purchase.'
      );
      return;
    }

    if (data.refunded) {
      berealStatus('Purchase rejected. Your wallet was refunded.');
      return;
    }

    if (!data.success || !data.phoneNumber) {
      throw new Error(data.message || 'Purchase unsuccessful.');
    }

    berealStatus('Number purchased successfully!');

    const result = document.createElement('div');
    result.className = 'purchase-result';

    const heading = document.createElement('strong');
    heading.textContent = 'YOUR OTP NUMBER';

    const number = document.createElement('div');
    number.textContent = data.phoneNumber;

    const charge = document.createElement('p');
    charge.textContent =
      'Charged: ₦' +
      Number(data.chargedNaira || 0).toLocaleString('en-NG');

    result.append(heading, number, charge);

    $('socioResult').replaceChildren(result);

    if (typeof loadWallet === 'function') await loadWallet();
    if (typeof loadWalletTransactions === 'function') {
      await loadWalletTransactions();
    }
    if (typeof loadMyNumbers === 'function') await loadMyNumbers();

  } catch (error) {
    console.error('BEREAL PURCHASE:', error);
    berealStatus(error.message || 'Purchase failed.');

  } finally {
    berealPurchaseBusy = false;
    button.textContent = 'BUY OTP NUMBER';

    const price = Number(
      berealSelectedService?.customer_price_naira
    );

    button.disabled =
      !berealSelectedService ||
      !Number.isFinite(price) ||
      price <= 0 ||
      berealSelectedService.stock === 0;
  }
});
