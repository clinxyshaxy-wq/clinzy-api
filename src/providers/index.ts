
import type { NumberProvider, ProviderId } from './types';

const providers = new Map<ProviderId, NumberProvider>();

export function registerProvider(provider: NumberProvider): void {
  if (!provider || !provider.id) {
    throw new Error('A valid provider is required.');
  }

  providers.set(provider.id, provider);
}

export function getProviderIds(): ProviderId[] {
  return Array.from(providers.keys());
}

export {
  getRentalProducts,
  getRentalStock,
  purchaseRental
} from './smspool';
