// Pipeline vocabulary shared by the web API, the MCP server and (via /api/meta) the UI.
// To add a stage or outcome, add it here — everything else reads from these lists.

export const STAGES = [
  { key: 'new', label: 'New', order: 1 },
  { key: 'attempted', label: 'Attempted', order: 2 },
  { key: 'connected', label: 'Connected', order: 3 },
  { key: 'qualified', label: 'Qualified', order: 4 },
  { key: 'meeting_booked', label: 'Meeting Booked', order: 5 },
  { key: 'proposal', label: 'Proposal Sent', order: 6 },
  { key: 'won', label: 'Won', order: 7, closed: true },
  { key: 'lost', label: 'Lost', order: 8, closed: true },
  { key: 'junk', label: 'Junk', order: 9, closed: true },
];
export const STAGE_KEYS = STAGES.map((s) => s.key);
export const CLOSED_STAGES = STAGES.filter((s) => s.closed).map((s) => s.key);

export const ACTIVITY_TYPES = ['call', 'whatsapp', 'email', 'sms', 'meeting', 'note'];
export const CONTACT_TYPES = ['call', 'whatsapp', 'email', 'sms', 'meeting'];
export const MESSAGE_TYPES = ['whatsapp', 'email', 'sms'];

export const OUTCOMES = [
  { key: 'no_answer', label: 'No answer', stage: 'attempted' },
  { key: 'busy', label: 'Busy', stage: 'attempted' },
  { key: 'switched_off', label: 'Switched off', stage: 'attempted' },
  { key: 'wrong_number', label: 'Wrong number', stage: 'junk' },
  { key: 'sent', label: 'Message sent', stage: 'attempted' },
  { key: 'replied', label: 'Replied', stage: 'connected' },
  { key: 'connected', label: 'Talked', stage: 'connected' },
  { key: 'callback', label: 'Call back later', stage: 'connected' },
  { key: 'interested', label: 'Interested', stage: 'qualified' },
  { key: 'meeting_booked', label: 'Meeting booked', stage: 'meeting_booked' },
  { key: 'not_interested', label: 'Not interested', stage: 'lost' },
  { key: 'not_qualified', label: 'Not a fit', stage: 'lost' },
];
// Tried, but nobody was reached / somebody really answered.
export const NOT_REACHED = ['no_answer', 'busy', 'switched_off'];
export const TALKED = ['connected', 'callback', 'interested', 'meeting_booked', 'replied', 'not_interested', 'not_qualified'];
export const OUTCOME_KEYS = OUTCOMES.map((o) => o.key);

export const ROLES = ['admin', 'manager', 'caller'];

// Given the current stage and a new outcome, decide the stage the lead should move to.
// Only moves forward through the open pipeline; closed stages (won/lost/junk) are only
// changed by an explicit stage update, except a positive outcome can re-open a lost lead.
export function stageAfterOutcome(currentStage, outcomeKey) {
  const outcome = OUTCOMES.find((o) => o.key === outcomeKey);
  if (!outcome) return currentStage;
  const order = (k) => STAGES.find((s) => s.key === k)?.order ?? 0;
  const target = outcome.stage;
  if (currentStage === 'won') return currentStage;
  if (CLOSED_STAGES.includes(target)) {
    // negative outcomes close the lead unless it is already further along (meeting/proposal)
    if (order(currentStage) >= order('meeting_booked') && target !== 'junk') return currentStage;
    return target;
  }
  if (CLOSED_STAGES.includes(currentStage)) {
    return ['interested', 'meeting_booked', 'replied', 'connected', 'callback'].includes(outcomeKey) ? target : currentStage;
  }
  return order(target) > order(currentStage) ? target : currentStage;
}
