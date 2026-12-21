export type Country = { iso2: string; name: string; callingCode: string; enabled: boolean };
export type ProviderNumber = { providerNumberId: string; e164: string; countryIso2: string; capabilities: string[] };
export type IncomingSms = { providerMessageId: string; to: string; from: string; text: string; receivedAt: Date };

/** Implement this interface only with an authorized telecom provider's documented API. */
export interface NumberProvider {
  readonly name: string;
  listCountries(): Promise<Country[]>;
  listAvailableNumbers(countryIso2: string): Promise<ProviderNumber[]>;
  provisionNumber(providerNumberId: string): Promise<ProviderNumber>;
  releaseNumber(providerNumberId: string): Promise<void>;
  verifyWebhook?(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<boolean>;
}
