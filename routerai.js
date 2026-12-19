const extension = globalThis.browser ?? globalThis.chrome;
export const defaultModel = 'openai/gpt-6-luna';
const endpoint = 'https://routerai.ru/api/v1/chat/completions';

export class RouterAIError extends Error {}

export async function getConnection() {
  const [{ apiKey }, { model }] = await Promise.all([
    extension.storage.session.get('apiKey'),
    extension.storage.local.get('model'),
  ]);
  return { apiKey, model: model || defaultModel };
}

export function describeRouterError(error) {
  if (error instanceof RouterAIError) return error.message;
  if (error.name === 'TimeoutError') return 'RouterAI не ответил вовремя. Повторите запрос.';
  return 'Ошибка связи с RouterAI. Проверьте доступность сервиса из этой сети.';
}

function apiError(code) {
  const messages = {
    400: 'RouterAI отклонил запрос. Проверьте ID модели.',
    401: 'RouterAI отклонил API-ключ. Проверьте ключ в настройках.',
    402: 'Недостаточно средств на балансе RouterAI.',
    403: 'RouterAI отказал в доступе. Проверьте ключ и разрешения модели.',
    404: 'Модель недоступна. Проверьте её ID в каталоге RouterAI.',
    429: 'Достигнут лимит запросов RouterAI. Попробуйте позже.',
  };
  return messages[code] || `RouterAI вернул ошибку HTTP ${code}.`;
}

export async function askRouter(
  { apiKey, model },
  messages,
  { timeout = 60000, maxTokens = 1200, jsonMode = false, reasoningEffort } = {},
) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
    body: JSON.stringify({
      model: model || defaultModel,
      max_completion_tokens: maxTokens,
      messages,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    }),
  });

  if (!response.ok) {
    throw new RouterAIError(apiError(response.status));
  }

  const payload = await response.json();
  const choice = payload.choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason === 'length') {
    throw new RouterAIError('RouterAI оборвал ответ по лимиту токенов. Попробуйте другую модель.');
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw new RouterAIError('Модель вернула пустой ответ. Попробуйте другую модель.');
  }
  return content.trim();
}

export function userContent(text, images = []) {
  if (!images.length) return text;
  return [
    { type: 'text', text },
    ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
  ];
}
