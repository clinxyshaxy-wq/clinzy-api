
import type { NumberProvider } from './types';

const providers = new Map<string, NumberProvider>();

export function registerProvider(provider: NumberProvider) {
  providers.set(provider.id, provider);
}

export function getProvider(id: string): NumberProvider {
  const provider = providers.get(id);

  if (!provider) {
    throw new Error(`Provider not registered: ${id}`);
  }

  return provider;
}

export function getProviderIds(): string[] {
  return Array.from(providers.keys());
}
