import { NumberProvider } from './types';

const providers = new Map<string, NumberProvider>();
export function registerProvider(provider: NumberProvider) { providers.set(provider.name, provider); }
export function getProvider(name: string) { return providers.get(name); }
export function listProviderNames() { return [...providers.keys()]; }
// No provider is registered by default. Add an adapter only after reviewing its official API and commercial terms.
