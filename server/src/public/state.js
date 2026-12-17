import { publish } from '../lib/eventBus.js';

// Live status of the public webhook features, shown in the dashboard via GET /api/system.
// Never put secrets in here: it is returned to the browser as-is.
export const publicState = {
  tunnel: { status: 'disabled', url: null, message: null },
  github: { status: 'disabled', repo: null, sourceId: null, message: null },
  traffic: { status: 'disabled', seconds: 0, target: null, sent: 0 },
};

export function updatePublicState(section, values) {
  Object.assign(publicState[section], values);
  publish('system.updated', { section });
}
