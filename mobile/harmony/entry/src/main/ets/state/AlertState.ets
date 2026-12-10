import { common, Want } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';

const ACTION: string = 'com.infosearchplatform.silverreminder.OPEN_ALERT';
const KEY: string = 'last_opened_alert';
const SUBSCRIPTION_KEY: string = 'silver_market_subscription';
const ID: RegExp = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export type AlertSubscription = 'NOT_SUBSCRIBED' | 'SUBSCRIBED' | 'PUSH_ALLOWED' |
  'PUSH_REVOKE_PENDING' | 'REVOKE_PENDING';

async function alertStore(context: common.UIAbilityContext): Promise<preferences.Preferences> {
  return preferences.getPreferences(context, {name: 'silver_reminder'});
}

export async function readAlertSubscription(context: common.UIAbilityContext): Promise<AlertSubscription> {
  const value: preferences.ValueType = await (await alertStore(context)).get(SUBSCRIPTION_KEY, 'NOT_SUBSCRIBED');
  if (value === 'SUBSCRIBED' || value === 'PUSH_ALLOWED' || value === 'REVOKE_PENDING' ||
    value === 'PUSH_REVOKE_PENDING') {
    return value;
  }
  return 'NOT_SUBSCRIBED';
}

export async function saveAlertSubscription(context: common.UIAbilityContext, value: AlertSubscription): Promise<void> {
  const store = await alertStore(context);
  await store.put(SUBSCRIPTION_KEY, value);
  await store.flush();
}

export async function readOpenedAlert(context: common.UIAbilityContext): Promise<string> {
  const record: preferences.ValueType = await (await alertStore(context)).get(KEY, '');
  return typeof record === 'string' && record.length <= 100 ? record : '';
}

export async function recordOpenedAlert(context: common.UIAbilityContext, want: Want): Promise<void> {
  if (want.action !== ACTION) {
    return;
  }
  const id = want.parameters?.['notificationId'];
  const kind = want.parameters?.['kind'];
  if (typeof id !== 'string' || !ID.test(id) || (kind !== 'TEST' && kind !== 'LIVE')) {
    return;
  }
  const now: string = new Date().toISOString();
  const value: string = id.toLowerCase() + '|' + kind + '|' + now;
  const store = await alertStore(context);
  await store.put(KEY, value);
  await store.flush();
  AppStorage.setOrCreate<string>('silverLastOpened', value);
  AppStorage.setOrCreate<string>('silverReceiptStatus', '');
}
