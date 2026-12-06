import { DurableObject } from 'cloudflare:workers';
import worker, { QuoteRelay } from './worker.mjs';

export default worker;

export class MarketQuotes extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.relay = new QuoteRelay(state, env);
  }

  fetch(request) {
    return this.relay.fetch(request);
  }

  alarm() {
    return this.relay.alerts.alarm();
  }
}
