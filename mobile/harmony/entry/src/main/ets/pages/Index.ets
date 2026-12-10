import { common } from '@kit.AbilityKit';
import { BusinessError, pasteboard } from '@kit.BasicServicesKit';
import { notificationManager } from '@kit.NotificationKit';
import { pushService } from '@kit.PushKit';
import { AlertSubscription, readAlertSubscription, readOpenedAlert, saveAlertSubscription } from '../state/AlertState';

const ink: string = '#142B26';
const muted: string = '#52665E';
const green: string = '#16604E';

@Entry
@Component
struct Index {
  @StorageLink('silverLastOpened') private lastOpened: string = '';
  @StorageLink('silverReceiptStatus') private receiptStatus: string = '';
  @State private notification: string = '正在检查';
  @State private notificationAllowed: boolean = false;
  @State private pairingStatus: string = '';
  @State private pushToken: string = '';
  @State private tokenVisible: boolean = false;
  @State private busy: boolean = false;
  @State private subscription: AlertSubscription = 'NOT_SUBSCRIBED';
  @State private subscriptionLoaded: boolean = false;

  aboutToAppear(): void {
    this.loadOpenedAlert();
  }

  onPageShow(): void {
    this.refreshNotifications();
    if (!this.busy) {
      this.loadSubscription();
    }
  }

  onPageHide(): void {
    this.tokenVisible = false;
  }

  private context(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }

  private async loadOpenedAlert(): Promise<void> {
    try {
      const value: string = await readOpenedAlert(this.context());
      if (!this.lastOpened) {
        this.lastOpened = value;
      }
    } catch {
      this.receiptStatus = '手机本地记录暂时读不到。';
    }
  }

  private async refreshNotifications(): Promise<void> {
    try {
      const enabled: boolean = await notificationManager.isNotificationEnabled();
      this.notificationAllowed = enabled;
      this.notification = enabled ? '系统通知已允许' : '系统通知待授权';
      if (!enabled) {
        this.pushToken = '';
        this.tokenVisible = false;
      }
    } catch {
      this.notificationAllowed = false;
      this.pushToken = '';
      this.tokenVisible = false;
      this.notification = '系统通知状态未知';
    }
  }

  private async loadSubscription(): Promise<void> {
    this.subscriptionLoaded = false;
    try {
      this.subscription = await readAlertSubscription(this.context());
      if (this.subscription !== 'PUSH_ALLOWED') {
        this.tokenVisible = false;
        this.pushToken = '';
      }
      this.subscriptionLoaded = true;
    } catch {
      this.pairingStatus = '暂时读不到订阅状态，请重新打开白银搜集。';
    }
  }

  private async subscribe(): Promise<void> {
    if (!this.subscriptionLoaded || this.busy || this.subscription !== 'NOT_SUBSCRIBED') {
      return;
    }
    this.busy = true;
    try {
      await saveAlertSubscription(this.context(), 'SUBSCRIBED');
      this.subscription = 'SUBSCRIBED';
      this.pairingStatus = '';
    } catch {
      this.pairingStatus = '订阅保存失败，请重试。';
      return;
    } finally {
      this.busy = false;
    }
    this.confirmPushConsent();
  }

  private confirmPushConsent(): void {
    if (this.subscription !== 'SUBSCRIBED' || this.busy) {
      return;
    }
    this.getUIContext().showAlertDialog({
      title: '接收这项订阅的手机推送？',
      message: '当电脑检测到符合订阅条件的白银供需、库存或持有成本重要变化，允许通过华为推送提醒这台手机。你可以随时取消订阅。',
      primaryButton: { value: '暂不开启', action: () => {} },
      secondaryButton: { value: '允许推送', action: () => { this.allowSubscriptionPush(); } }
    });
  }

  private async allowSubscriptionPush(): Promise<void> {
    if (this.subscription !== 'SUBSCRIBED' || this.busy) {
      return;
    }
    this.busy = true;
    try {
      await saveAlertSubscription(this.context(), 'PUSH_ALLOWED');
      this.subscription = 'PUSH_ALLOWED';
      this.pairingStatus = '已同意接收手机推送。首次使用请将配对码填入电脑工作台。';
    } catch {
      this.pairingStatus = '推送授权保存失败，请重试。';
    } finally {
      this.busy = false;
    }
  }

  private async stopPush(cancelSubscription: boolean): Promise<void> {
    if (this.busy || !this.subscriptionLoaded || this.subscription === 'NOT_SUBSCRIBED') {
      return;
    }
    this.busy = true;
    this.tokenVisible = false;
    this.pushToken = '';
    const cancel = cancelSubscription || this.subscription === 'REVOKE_PENDING';
    const endState: AlertSubscription = cancel ? 'NOT_SUBSCRIBED' : 'SUBSCRIBED';
    try {
      if (this.subscription === 'PUSH_ALLOWED' || this.subscription === 'REVOKE_PENDING' ||
        this.subscription === 'PUSH_REVOKE_PENDING') {
        const pending: AlertSubscription = cancel ? 'REVOKE_PENDING' : 'PUSH_REVOKE_PENDING';
        await saveAlertSubscription(this.context(), pending);
        this.subscription = pending;
        await pushService.deleteToken();
      }
      await saveAlertSubscription(this.context(), endState);
      this.subscription = endState;
      this.pairingStatus = cancel ? '已取消订阅。' : '手机推送已关闭，订阅保留。';
    } catch {
      this.pairingStatus = '停用尚未完成。请重试撤销，或先从手机设置关闭通知。';
    } finally {
      this.busy = false;
    }
  }

  private async enableNotifications(): Promise<void> {
    try {
      await notificationManager.requestEnableNotification(this.context());
    } catch {
      this.pairingStatus = '请在手机设置中检查本应用的通知权限。';
    } finally {
      await this.refreshNotifications();
    }
  }

  private async preparePairing(): Promise<void> {
    if (this.subscription !== 'PUSH_ALLOWED' || !this.notificationAllowed || !this.subscriptionLoaded || this.busy) {
      return;
    }
    this.busy = true;
    this.tokenVisible = false;
    this.pushToken = '';
    this.pairingStatus = '';
    try {
      if (await readAlertSubscription(this.context()) !== 'PUSH_ALLOWED') {
        await this.loadSubscription();
        return;
      }
      const token = await pushService.getToken();
      if (await readAlertSubscription(this.context()) !== 'PUSH_ALLOWED' || !this.notificationAllowed) {
        await this.loadSubscription();
        return;
      }
      this.pushToken = token;
      this.pairingStatus = this.pushToken !== '' ? '配对码已生成' : '华为推送暂未返回配对码。';
    } catch (reason) {
      const error = reason as BusinessError;
      this.pairingStatus = typeof error?.code === 'number'
        ? '获取配对码失败。错误码 ' + String(error.code)
        : '获取配对码失败。请检查签名、Push Kit 开通状态和手机网络。';
    } finally {
      this.busy = false;
    }
  }

  private async copyToken(): Promise<void> {
    if (this.subscription !== 'PUSH_ALLOWED' || this.busy || !this.notificationAllowed ||
      !this.subscriptionLoaded || !this.pushToken) {
      return;
    }
    try {
      if (await readAlertSubscription(this.context()) !== 'PUSH_ALLOWED' || !this.notificationAllowed) {
        await this.loadSubscription();
        return;
      }
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, this.pushToken);
      const property = data.getProperty();
      property.shareOption = pasteboard.ShareOption.LOCALDEVICE;
      data.setProperty(property);
      await pasteboard.getSystemPasteboard().setData(data);
      this.tokenVisible = false;
      this.pairingStatus = '已复制到手机剪贴板。请通过你信任的方式填入电脑工作台。';
    } catch {
      this.pairingStatus = '复制失败。可以查看配对码后手工输入。';
    }
  }

  @Builder
  private pairingCard(): void {
    Column({space: 12}) {
      Text('白银市场重大变动').fontColor(ink).fontSize(20).fontWeight(FontWeight.Bold)
      Text('关注白银供需、库存和持有成本的重要变化。提醒由电脑工作台按你的订阅规则筛选。')
        .fontColor(muted).fontSize(14).lineHeight(21)
      if (this.subscription === 'NOT_SUBSCRIBED') {
        Text('未订阅 · 手机推送关闭').fontColor(muted).fontSize(15)
        Button('订阅这项提醒').width('100%').backgroundColor(green).enabled(this.subscriptionLoaded && !this.busy)
          .onClick(() => { this.subscribe(); })
      } else if (this.subscription === 'REVOKE_PENDING' || this.subscription === 'PUSH_REVOKE_PENDING') {
        Text('正在停用手机推送').fontColor(muted).fontSize(15)
        Button('重试撤销手机推送').width('100%').backgroundColor(green).enabled(this.subscriptionLoaded && !this.busy)
          .onClick(() => { this.stopPush(this.subscription === 'REVOKE_PENDING'); })
      } else {
        Text(this.subscription === 'PUSH_ALLOWED' ? '已订阅 · 已同意手机推送' : '已订阅 · 手机推送关闭')
          .fontColor(green).fontSize(15)
        if (this.subscription === 'SUBSCRIBED') {
          Button('开启手机推送').width('100%').backgroundColor(green).enabled(this.subscriptionLoaded && !this.busy)
            .onClick(() => { this.confirmPushConsent(); })
        } else {
          Button('关闭手机推送').width('100%').backgroundColor('#DCEAE3').fontColor(ink)
            .enabled(this.subscriptionLoaded && !this.busy)
            .onClick(() => { this.stopPush(false); })
        }
        Button('取消订阅').width('100%').backgroundColor('#DCEAE3').fontColor(ink).enabled(this.subscriptionLoaded && !this.busy)
          .onClick(() => { this.stopPush(true); })
      }
      if (this.subscription === 'PUSH_ALLOWED') {
        Text(this.notification).fontColor(muted).fontSize(14)
        if (!this.notificationAllowed) {
          Button('开启系统通知').width('100%').backgroundColor(green)
            .onClick(() => { this.enableNotifications(); })
        }
        if (!this.pushToken) {
          Button(this.busy ? '正在获取' : '获取配对码').width('100%')
            .backgroundColor('#DCEAE3').fontColor(ink).enabled(this.notificationAllowed && !this.busy)
            .onClick(() => { this.preparePairing(); })
        }
      }
      if (this.pushToken && this.notificationAllowed && this.subscriptionLoaded) {
        Row({space: 8}) {
          Button('复制配对码').layoutWeight(1).backgroundColor(green)
            .onClick(() => { this.copyToken(); })
          Button(this.tokenVisible ? '隐藏' : '查看配对码').layoutWeight(1).backgroundColor('#DCEAE3').fontColor(ink)
            .onClick(() => { this.tokenVisible = !this.tokenVisible; })
        }.width('100%')
      }
      if (this.tokenVisible && this.pushToken && this.notificationAllowed && this.subscriptionLoaded) {
        Text(this.pushToken).fontSize(14).fontColor(ink).wordBreak(WordBreak.BREAK_ALL)
      }
      if (this.pairingStatus) {
        Text(this.pairingStatus).fontSize(14).fontColor(muted)
      }
    }.width('100%').padding(20).borderRadius(20).backgroundColor('#FFFFFF').alignItems(HorizontalAlign.Start)
  }

  @Builder
  private latestCard(): void {
    Column({space: 8}) {
      Text('最近一次打开的提醒').fontSize(20).fontColor(ink).fontWeight(FontWeight.Bold)
      if (this.lastOpened) {
        Text(this.lastOpened.split('|')[1] === 'TEST' ? '测试提醒' : '白银订阅提醒')
          .fontSize(17).fontColor(green)
        Text(this.lastOpened.split('|')[0]).fontSize(13).fontColor(muted).wordBreak(WordBreak.BREAK_ALL)
        Text(new Date(this.lastOpened.split('|')[2]).toLocaleString()).fontSize(13).fontColor(muted)
      } else {
        Text('手机尚无打开记录。').fontSize(15).fontColor(muted)
      }
      if (this.receiptStatus) {
        Text(this.receiptStatus).fontSize(14).fontColor(muted)
      }
      Text('新闻正文和分析在电脑工作台查看。').fontSize(14).fontColor(muted)
    }.width('100%').padding(20).borderRadius(20).backgroundColor('#FFFFFF').alignItems(HorizontalAlign.Start)
  }

  build() {
    Scroll() {
      Column({space: 18}) {
        Text('白银提醒').fontSize(34).fontColor(ink).fontWeight(FontWeight.Bold)
        Text('接收你的电脑工作台发出的重要提醒。').fontSize(16).fontColor(muted).lineHeight(23)
        this.pairingCard()
        this.latestCard()
      }.width('100%').constraintSize({maxWidth: 580}).padding(20).alignItems(HorizontalAlign.Start)
    }.width('100%').height('100%').backgroundColor('#EDF2EF')
  }
}
