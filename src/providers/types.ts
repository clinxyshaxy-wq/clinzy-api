
export type ProviderId = string;

export interface ProviderNumber {
  id: string;
  phoneNumber: string;
  countryIso2: string;
  countryName: string;
  provider: ProviderId;
  status: 'available' | 'assigned' | 'released';
}

export interface IncomingSms {
  providerMessageId: string;
  phoneNumber: string;
  sender: string;
  message: string;
  receivedAt: Date;
}

export interface NumberProvider {
  id: ProviderId;
  listCountries(): Promise<unknown[]>;
  getBalance(): Promise<unknown>;
  rentNumber(countryIso2: string): Promise<ProviderNumber>;
  releaseNumber(providerNumberId: string): Promise<void>;
}
