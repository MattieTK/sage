import { workersModelInfo } from '../shared/models';

export const QUOTA_MESSAGE = `No included AI requests are available. Daily allowances reset at midnight UTC where enabled.`;

// Both SDKs request raw responses. A 403 signals a lasting refusal so neither one retries it
// like temporary provider throttling. Include the error shapes read by pi and the chat adapters.
export async function meteredRequest(reserve: () => Promise<boolean>, send: () => Promise<Response>): Promise<Response> {
  if (await reserve()) return send();
  return Response.json({ message: QUOTA_MESSAGE, error: { code: 'ai_quota', type: 'ai_quota', message: QUOTA_MESSAGE } }, { status: 403 });
}

/** Gate the binding itself so model retries, follow-ups and pi's context compaction all count.
 * Saved pi checkpoints can still name a retired model. Resolve them again at the last hop. */
export function workersBinding(binding: Ai | undefined, reserve: () => Promise<boolean>) {
  return {
    async run(id: string, input: Record<string, unknown>, options: AiOptions) {
      if (!binding) throw new Error('Workers AI is unavailable on this server.');
      const model = workersModelInfo(id);
      return meteredRequest(reserve, () => binding.run(model.id, input, options) as unknown as Promise<Response>);
    },
  } as unknown as Ai;
}
