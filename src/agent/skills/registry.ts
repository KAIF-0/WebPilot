import type { SkillSpec } from '../../shared/types';

export const SKILLS: SkillSpec[] = [
  {
    id: 'observe_before_act',
    name: 'Observe Before Act',
    description: 'Inspect the current page and confirm target elements before interacting.',
    whenToUse: 'Before any click/fill/select on a page, and after navigation or major DOM changes.',
    requiredTools: ['inspect_page','find_element'],
    limitations: ['Snapshot is bounded and may miss offscreen content until scrolled.'],
    instructions: [
      'Inspect the page before acting.',
      'Use element refs from the latest snapshot only.',
      'If the page changed, reinspect before the next action.',
      'Prefer semantic element names/roles over positional guesses.'
    ],
    doNotUseWhen: ['The task is general knowledge with no page interaction.']
  },
  {
    id: 'form_fill_safe',
    name: 'Safe Form Fill',
    description: 'Collect required fields, validate constraints, and fill forms safely.',
    whenToUse: 'When user asks to fill or complete a form.',
    requiredTools: ['inspect_page','fill_field','type_text','select_option','set_checkbox','request_user_input'],
    limitations: ['Cannot bypass CAPTCHA/OTP/login walls.'],
    instructions: [
      'Inspect required/optional fields and constraints first.',
      'Ask user for missing or ambiguous required values before modifying.',
      'Respect maxLength/pattern/options; never silently truncate.',
      'Do not submit unless user explicitly asked or approved when consequential.'
    ],
    doNotUseWhen: ['No form interaction requested.']
  },
  {
    id: 'research_and_synthesize',
    name: 'Research and Synthesize',
    description: 'Search/browse multiple sources, collect evidence, and answer the original question.',
    whenToUse: 'Research or hybrid requests needing external information.',
    requiredTools: ['navigate_to','inspect_page','extract_links','read_element','scroll_page','wait_for_condition'],
    limitations: ['Only public/accessible pages; evidence must be cited by URL/title.'],
    instructions: [
      'Define what information is needed before browsing.',
      'Inspect multiple relevant sources when possible.',
      'Save findings with source URL/title/evidence text.',
      'Mark uncertain/conflicting info as unverified/contradictory.',
      'Synthesize a final answer that directly addresses the request.'
    ],
    doNotUseWhen: ['Answer is already known without browsing or page context is sufficient.']
  },
  {
    id: 'page_read_only',
    name: 'Page Read Only',
    description: 'Read/summarize current page content without interacting with controls.',
    whenToUse: 'Current-page questions or summarization requests.',
    requiredTools: ['inspect_page','scroll_page','read_element','extract_links'],
    limitations: ['No clicks/forms/navigation/state-changing actions.'],
    instructions: [
      'Inspect visible content first.',
      'Scroll only to read more content when needed.',
      'Do not click, type, submit, or navigate.'
    ],
    doNotUseWhen: ['User requested an action on the page.']
  },
  {
    id: 'recovery_and_backtrack',
    name: 'Recovery and Backtrack',
    description: 'Recover from stale refs, failed navigation, or no-progress loops.',
    whenToUse: 'When an action fails, refs are stale, or strategy makes no progress.',
    requiredTools: ['inspect_page','wait_for_condition','navigate_to','scroll_page'],
    limitations: ['Back navigation may change page state; always reinspect.'],
    instructions: [
      'Reinspect after navigation/DOM changes or stale refs.',
      'Do not repeat identical failed action without a meaningful change.',
      'Try an alternative query/path/source when current path is low quality.',
      'Stop with a clear reason when budget exhausted or task impossible.'
    ]
  }
];

export function listSkills() { return SKILLS.map(s => ({ ...s, requiredTools:[...s.requiredTools], instructions:[...s.instructions], limitations:[...s.limitations], doNotUseWhen: s.doNotUseWhen ? [...s.doNotUseWhen] : undefined })); }
export function getRelevantSkills(intentType: string): SkillSpec[] {
  const all = listSkills();
  if (intentType === 'general') return [];
  if (intentType === 'page_read') return all.filter(s => ['observe_before_act','page_read_only','recovery_and_backtrack'].includes(s.id));
  if (intentType === 'research') return all.filter(s => ['observe_before_act','research_and_synthesize','recovery_and_backtrack'].includes(s.id));
  if (intentType === 'hybrid') return all.filter(s => ['observe_before_act','research_and_synthesize','form_fill_safe','recovery_and_backtrack'].includes(s.id));
  if (intentType === 'action') return all.filter(s => ['observe_before_act','form_fill_safe','recovery_and_backtrack'].includes(s.id));
  return all.filter(s => s.id === 'observe_before_act');
}
