export interface InlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramClient {
  sendMessage(chatId: string, text: string, buttons?: InlineButton[][]): Promise<void>;
  answerCallback(callbackId: string, text?: string): Promise<void>;
}

export class HttpTelegramClient implements TelegramClient {
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(token: string, fetchImpl: typeof fetch = fetch) {
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  private async call(method: string, body: object): Promise<void> {
    const res = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`telegram ${method} falhou: ${res.status}`);
  }

  sendMessage(chatId: string, text: string, buttons?: InlineButton[][]): Promise<void> {
    return this.call('sendMessage', {
      chat_id: chatId,
      text,
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
    });
  }

  answerCallback(callbackId: string, text?: string): Promise<void> {
    return this.call('answerCallbackQuery', {
      callback_query_id: callbackId,
      ...(text ? { text } : {}),
    });
  }
}

/** Cliente nulo para quando o bot não está configurado. */
export class NoopTelegramClient implements TelegramClient {
  async sendMessage(): Promise<void> {}
  async answerCallback(): Promise<void> {}
}
