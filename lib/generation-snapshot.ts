import type { ChatMessage, ReasoningEffort } from './model-gateway';

export type GenerationBody = {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  max_tokens: number;
  reasoning_effort?: ReasoningEffort;
};
export type GenerationAttempt = {
  id: string;
  recordedAt: string;
  status: 'prepared' | 'response_received' | 'transport_uncertain';
  responseAt?: string;
  httpStatus?: number;
  body: GenerationBody;
};
export type GenerationSnapshot = {
  version: 1;
  sourceRunId?: string;
  sourceCaseId?: string;
  reused?: boolean;
  attempts: GenerationAttempt[];
};
export type GenerationObserver = (attempt: GenerationAttempt) => Promise<void>;

/** Only allowlisted request body fields enter evidence. Never copy RequestInit or config. */
export function generationAttempt(body: GenerationBody): GenerationAttempt {
  return {
    id: crypto.randomUUID(), recordedAt: new Date().toISOString(), status: 'prepared',
    body: {
      model: body.model,
      messages: body.messages.map(({ role, content }) => ({ role, content })),
      temperature: body.temperature, max_tokens: body.max_tokens,
      ...(body.reasoning_effort ? { reasoning_effort: body.reasoning_effort } : {}),
    },
  };
}
