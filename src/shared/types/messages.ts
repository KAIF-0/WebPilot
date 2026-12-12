import { z } from 'zod';

// Messages from side panel -> background
export const uiToBg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PANEL_HELLO'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('PANEL_PING'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('GET_SESSION'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('START_TASK'), tabId: z.number().int().nonnegative(), instruction: z.string().min(1).max(8000) }),
  z.object({ type: z.literal('CANCEL_TASK'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('PAUSE_TASK'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('RESUME_TASK'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('ANSWER_QUESTION'), tabId: z.number().int().nonnegative(), questionId: z.string(), answer: z.string().min(1).max(8000) }),
  z.object({ type: z.literal('APPROVAL_DECISION'), tabId: z.number().int().nonnegative(), approvalId: z.string(), approved: z.boolean() }),
  z.object({ type: z.literal('GET_SETTINGS') }),
  z.object({ type: z.literal('SAVE_SETTINGS'), settings: z.any() }),
  z.object({ type: z.literal('CLEAR_SETTINGS') }),
  z.object({ type: z.literal('TEST_PROVIDER'), settings: z.any().optional() }),
  z.object({ type: z.literal('CLEAR_SESSION'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('PANEL_CLOSING'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('GENERAL_CHAT_SEND'), tabId: z.number().int().nonnegative(), message: z.string().min(1).max(12000), includePage: z.boolean() }),
  z.object({ type: z.literal('GENERAL_CHAT_CLEAR'), tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal('GENERAL_CHAT_SET_INCLUDE_PAGE'), tabId: z.number().int().nonnegative(), includePage: z.boolean() }),
]);
export type UIToBg = z.infer<typeof uiToBg>;

// Background -> content script
export const bgToContent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PING') }),
  z.object({ type: z.literal('GET_PAGE_INFO') }),
  z.object({ type: z.literal('INSPECT_PAGE'), maxChars: z.number().int().positive() }),
  z.object({ type: z.literal('FIND_ELEMENT'), description: z.string() }),
  z.object({ type: z.literal('CLICK_ELEMENT'), ref: z.string() }),
  z.object({ type: z.literal('FILL_FIELD'), ref: z.string(), value: z.string() }),
  z.object({ type: z.literal('TYPE_TEXT'), ref: z.string(), text: z.string(), append: z.boolean().optional() }),
  z.object({ type: z.literal('SELECT_OPTION'), ref: z.string(), value: z.string() }),
  z.object({ type: z.literal('SET_CHECKBOX'), ref: z.string(), checked: z.boolean() }),
  z.object({ type: z.literal('SELECT_RADIO'), ref: z.string() }),
  z.object({ type: z.literal('HOVER_ELEMENT'), ref: z.string() }),
  z.object({ type: z.literal('PRESS_KEY'), key: z.string(), ref: z.string().optional() }),
  z.object({ type: z.literal('SCROLL_PAGE'), direction: z.enum(['up', 'down', 'top', 'bottom']), amount: z.number().int().optional(), containerRef: z.string().optional() }),
  z.object({ type: z.literal('SCROLL_TO_ELEMENT'), ref: z.string() }),
  z.object({ type: z.literal('EXTRACT_LINKS'), limit: z.number().int().optional() }),
  z.object({ type: z.literal('READ_ELEMENT'), ref: z.string() }),
  z.object({ type: z.literal('WAIT_FOR_CONDITION'), condition: z.enum(['text_present', 'selector_present', 'url_contains', 'quiet_dom']), value: z.string().optional(), timeoutMs: z.number().int().positive() }),
  z.object({ type: z.literal('NAVIGATE_TO'), url: z.string().url() }),
  z.object({ type: z.literal('GO_BACK') }),
]);
export type BgToContent = z.infer<typeof bgToContent>;

// Push events background -> side panel
export type BgEvent =
  | { type: 'SESSION_UPDATED'; tabId: number }
  | { type: 'TASK_EVENT'; tabId: number; event: { kind: string; message: string; at: number } };


