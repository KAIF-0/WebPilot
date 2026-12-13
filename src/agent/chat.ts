import type { ChatMessage } from '../shared/types';
import { uid } from '../shared/utils';
import { sessionManager } from '../background/session-manager';
import { broadcastSessionUpdate } from '../background/messaging';

export function push(tabId: number, role: 'user' | 'assistant', content: string, meta?: ChatMessage['meta']) {
  sessionManager.pushMessage(tabId, { id: uid('m'), role, content, createdAt: Date.now(), meta });
  broadcastSessionUpdate(tabId);
}
