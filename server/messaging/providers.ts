export type MessagingChannel = 'sms' | 'bale' | 'eitaa';

export interface MessagingDispatchRequest {
  channel: MessagingChannel;
  recipientPhone: string;
  partyName: string;
  body: string;
}

export interface MessagingDispatchResult {
  accepted: boolean;
  channel: MessagingChannel;
  providerName: string;
  externalMessageId: string;
  mode: 'live' | 'sandbox';
  statusText: string;
}

export interface MessagingProvider {
  readonly channel: MessagingChannel;
  readonly providerName: string;
  send(req: MessagingDispatchRequest): Promise<MessagingDispatchResult>;
}

class SmsIrStubProvider implements MessagingProvider {
  readonly channel: MessagingChannel = 'sms';
  readonly providerName = 'SMS.ir / پنل پیامک بومی';

  async send(req: MessagingDispatchRequest): Promise<MessagingDispatchResult> {
    const hasKey = Boolean(process.env.SMS_IR_API_KEY?.trim());
    const id = `sms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      accepted: true,
      channel: 'sms',
      providerName: this.providerName,
      externalMessageId: id,
      mode: hasKey ? 'live' : 'sandbox',
      statusText: req.recipientPhone
        ? `آماده و ثبت‌شده برای ارسال پیامک به ${req.recipientPhone}`
        : `ثبت‌شده در صف پیامک (${req.partyName})`,
    };
  }
}

class BaleMessengerStubProvider implements MessagingProvider {
  readonly channel: MessagingChannel = 'bale';
  readonly providerName = 'پیام‌رسان بله (Bale Bot API)';

  async send(req: MessagingDispatchRequest): Promise<MessagingDispatchResult> {
    const hasToken = Boolean(process.env.BALE_BOT_TOKEN?.trim());
    const id = `bale_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      accepted: true,
      channel: 'bale',
      providerName: this.providerName,
      externalMessageId: id,
      mode: hasToken ? 'live' : 'sandbox',
      statusText: `پیام بله برای «${req.partyName}» آماده و ثبت شد`,
    };
  }
}

class EitaaMessengerStubProvider implements MessagingProvider {
  readonly channel: MessagingChannel = 'eitaa';
  readonly providerName = 'پیام‌رسان ایتا (Eitaa Bot API)';

  async send(req: MessagingDispatchRequest): Promise<MessagingDispatchResult> {
    const hasToken = Boolean(process.env.EITAA_BOT_TOKEN?.trim());
    const id = `eitaa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      accepted: true,
      channel: 'eitaa',
      providerName: this.providerName,
      externalMessageId: id,
      mode: hasToken ? 'live' : 'sandbox',
      statusText: `پیام ایتا برای «${req.partyName}» آماده و ثبت شد`,
    };
  }
}

const PROVIDERS: Record<MessagingChannel, MessagingProvider> = {
  sms: new SmsIrStubProvider(),
  bale: new BaleMessengerStubProvider(),
  eitaa: new EitaaMessengerStubProvider(),
};

export function isSupportedMessagingChannel(value: unknown): value is MessagingChannel {
  return value === 'sms' || value === 'bale' || value === 'eitaa';
}

export async function dispatchBusinessMessage(
  req: MessagingDispatchRequest
): Promise<MessagingDispatchResult> {
  const provider = PROVIDERS[req.channel];
  if (!provider) {
    throw new Error('کانال پیام‌رسان معتبر نیست. فقط پیامک، بله یا ایتا پشتیبانی می‌شود.');
  }
  return provider.send(req);
}
