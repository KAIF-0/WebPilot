import type { IntentClassification } from '../shared/types';

export function isConsequentialAction(name: string, args: any): { yes: boolean; reason: string } {
  if (name === 'navigate_to') return { yes: true, reason: 'Navigation can change page state or leave the current workflow.' };
  if (name === 'click_element') {
    const reason = String(args?.reason || '').toLowerCase();
    if (/(submit|send|pay|purchase|buy|delete|remove|publish|post|confirm|agree|accept|sign|apply|checkout|place order)/.test(reason)) {
      return { yes: true, reason: 'This click may trigger a consequential action.' };
    }
  }
  return { yes: false, reason: '' };
}

export function needsApproval(opts: {
  name: string;
  args: any;
  intent: IntentClassification;
  askBeforeConsequentialActions: boolean;
}): { required: boolean; reason: string } {
  const cons = isConsequentialAction(opts.name, opts.args);
  const isFinalSubmitLike = opts.name === 'click_element' && /(submit|send|apply|purchase|buy|checkout|place order|confirm|pay|delete|publish|post)/i.test(String(opts.args?.reason || '') + ' ' + JSON.stringify(opts.args || {}));
  const required = opts.askBeforeConsequentialActions && opts.intent.type !== 'page_read' && (
    isFinalSubmitLike ||
    (opts.name === 'navigate_to' && opts.intent.type !== 'research') ||
    (opts.name !== 'navigate_to' && cons.yes)
  );
  return { required, reason: cons.reason || (isFinalSubmitLike ? 'This action may submit or finalize something.' : '') };
}
