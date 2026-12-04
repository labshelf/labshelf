/** The AI credential port: each host keeps the user's API keys outside the synced library (in its secret store), by connection id, and core reads them through this interface. */
/** The providers that had keys before connections existed; their connection ids (`anthropic`, `openai`) keep those secrets, so hosts need no migration. */
export type AiProvider = 'anthropic' | 'openai';

export interface AiCredentialStore { get(connectionId: string): Promise<string | undefined>; set(connectionId: string, key: string): Promise<void>; delete(connectionId: string): Promise<void> }
