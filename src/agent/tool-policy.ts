export type AgentMode = 'agent' | 'general_readonly';

export const READ_ONLY_TOOLS = new Set([
  'get_page_info',
  'inspect_page',
  'find_element',
  'read_element',
  'extract_links',
  'scroll_page',
  'scroll_to_element',
  'wait_for_condition',
]);

export const AGENT_TOOLS = new Set([
  ...READ_ONLY_TOOLS,
  'click_element',
  'fill_field',
  'type_text',
  'select_option',
  'set_checkbox',
  'select_radio',
  'hover_element',
  'press_key',
  'navigate_to',
  'go_back',
  'save_finding',
  'request_user_input',
  'done',
]);

export function isToolAllowed(mode: AgentMode, name: string): boolean {
  return mode === 'general_readonly' ? READ_ONLY_TOOLS.has(name) : AGENT_TOOLS.has(name);
}

export function assertToolAllowed(mode: AgentMode, name: string): void {
  if (!isToolAllowed(mode, name)) {
    throw new Error(`Tool "${name}" is not allowed in ${mode} mode.`);
  }
}
