import type { EventBus } from '@earendil-works/pi-coding-agent';

export function isSshRouted(events: EventBus): boolean {
  let routed = false;
  events.emit('ssh:routing:query', () => {
    routed = true;
  });
  return routed;
}
