import { EventEmitter } from 'node:events';

export const eventBus = new EventEmitter();
eventBus.setMaxListeners(100);

export function publish(type, payload = {}) {
  eventBus.emit('change', { type, ...payload, emittedAt: new Date().toISOString() });
}
