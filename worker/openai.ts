import { meteredRequest } from './inference';
import { NO_OPENAI_SERVER_KEY } from '../shared/agents';

// Both SDKs need an API key to construct a client. Keep the actual secret out of SDK
// options, error metadata and pi checkpoints. Authenticate only at the final HTTP hop.
export const OPENAI_PLACEHOLDER = 'sk-sage-transport';

function failure(status: number, code: string, message: string) {
  return Response.json({ message, error: { message, code, type: code } }, { status });
}

export function openAIFetch(key: string | undefined, reserve?: () => Promise<boolean>): typeof fetch {
  return async (input, init) => {
    if (!key) return failure(403, 'model_unavailable', NO_OPENAI_SERVER_KEY);
    const url = input instanceof Request ? input.url : String(input);
    if (url !== 'https://api.openai.com/v1/responses') throw new Error('Unexpected OpenAI endpoint.');
    const send = async () => {
      const headers = new Headers(init?.headers);
      headers.set('Authorization', 'Bearer ' + key);
      const response = await fetch(input, { ...init, headers, redirect: 'error' });
      if (response.ok) return response;
      // Authentication errors can echo parts of the key. Never pass provider error
      // bodies to the SDK, which could log them or put them in a transcript.
      await response.body?.cancel();
      const { status } = response;
      if (status === 401 || status === 403) return reserve
        ? failure(status, 'model_unavailable', 'OpenAI rejected the server key. Choose another model or contact the administrator.')
        : failure(status, 'key_required', 'Check your OpenAI API key and model access in Settings → AI, or choose another model.');
      if (status === 404) return failure(status, 'model_unavailable', 'This OpenAI model is unavailable. Choose another model.');
      if (status === 429) return failure(status, 'openai_limit', 'OpenAI has reached a rate or billing limit. Check API usage or try again later.');
      return failure(status, 'openai_error', 'OpenAI could not answer. Try a new conversation or choose another model.');
    };
    return reserve ? meteredRequest(reserve, send) : send();
  };
}
