import { prisma } from '../db';
import { getConfig } from '../lib/settings';

export type Channel = 'SMS' | 'WHATSAPP' | 'EMAIL';

export interface OutboundMessage { channel: Channel; to: string; template: string; payload: Record<string, any>; body: string; }

export interface MessagingProvider {
  id: string;
  send(msg: OutboundMessage): Promise<{ ok: boolean; providerMessageId?: string; error?: string }>;
}

/** Default provider: records the message so the UI can show what would be sent. */
export class MockProvider implements MessagingProvider {
  id = 'mock';
  async send(_msg: OutboundMessage) {
    return { ok: true, providerMessageId: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  }
}

/**
 * Example adapter shape for a real gateway (Twilio, WhatsApp Cloud API, local SMS
 * aggregator). Implement send() with the provider's HTTP call and register it with
 * setMessagingProvider() at boot; the rest of the system does not change.
 */
export class HttpGatewayProvider implements MessagingProvider {
  id: string;
  constructor(private opts: { id: string; endpoint: string; token: string }) { this.id = opts.id; }
  async send(msg: OutboundMessage) {
    const res = await fetch(this.opts.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.opts.token}` },
      body: JSON.stringify({ to: msg.to, channel: msg.channel, text: msg.body }),
    });
    if (!res.ok) return { ok: false, error: `gateway ${res.status}` };
    const data: any = await res.json().catch(() => ({}));
    return { ok: true, providerMessageId: data.id };
  }
}

let provider: MessagingProvider = new MockProvider();
export function setMessagingProvider(p: MessagingProvider) { provider = p; }
export function getMessagingProvider() { return provider; }

const TEMPLATES: Record<string, (p: any) => string> = {
  order_ready: (p) => `Your order ${p.orderNo ?? ''} is ready for pickup at ${p.pharmacy ?? 'the pharmacy'}.`,
  refill_reminder: (p) => `Reminder: your medicine ${p.medicine ?? ''} is due for a refill${p.dueDate ? ` on ${p.dueDate}` : ''}.`,
  delivery_update: (p) => `Your delivery ${p.orderNo ?? ''} status: ${p.status}.`,
};

export async function queueNotification(opts: { branchId: string; channel: Channel; to: string; template: string; payload?: Record<string, any> }) {
  const cfg = await getConfig(opts.branchId);
  const payload = { pharmacy: cfg.pharmacyName, ...(opts.payload ?? {}) };
  const body = TEMPLATES[opts.template]?.(payload) ?? `${opts.template}: ${JSON.stringify(payload)}`;
  const record = await prisma.notification.create({
    data: { branchId: opts.branchId, channel: opts.channel, toAddress: opts.to, template: opts.template, payload: payload as any, providerId: provider.id },
  });
  try {
    const result = await provider.send({ channel: opts.channel, to: opts.to, template: opts.template, payload, body });
    return prisma.notification.update({
      where: { id: record.id },
      data: result.ok ? { status: 'SENT', sentAt: new Date() } : { status: 'FAILED', error: result.error ?? 'unknown error' },
    });
  } catch (e: any) {
    return prisma.notification.update({ where: { id: record.id }, data: { status: 'FAILED', error: e?.message ?? 'send failed' } });
  }
}
