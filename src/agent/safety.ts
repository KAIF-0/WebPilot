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
