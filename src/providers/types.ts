
export type ProviderId = string;

export interface ProviderNumber {
  id: string;
  phoneNumber: string;
  countryIso2: string;
  countryName: string;
  provider: ProviderId;
  status: 'available' | 'assigned' | 'released';
  rentalEndsAt?: Date;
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
  rentNumber(
    productId: string,
    days: number
  ): Promise<ProviderNumber>;
  renewNumber(
    providerNumberId: string,
    days: number
  ): Promise<void>;
  releaseNumber(providerNumberId: string): Promise<void>;
}
