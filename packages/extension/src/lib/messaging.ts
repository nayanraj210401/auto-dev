export interface RuntimeMessage<T = unknown> {
  type: string;
  payload?: T;
}

export async function sendRuntimeMessage<TResponse = unknown, TPayload = unknown>(
  message: RuntimeMessage<TPayload>
): Promise<TResponse> {
  return await chrome.runtime.sendMessage(message);
}

export function onRuntimeMessage<TPayload = unknown>(
  handler: (message: RuntimeMessage<TPayload>, sender: chrome.runtime.MessageSender) => void
): void {
  chrome.runtime.onMessage.addListener((message, sender) => {
    handler(message as RuntimeMessage<TPayload>, sender);
  });
}
