import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { recordOpenedAlert } from '../state/AlertState';

export default class AlertAbility extends UIAbility {
  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    this.acceptClick(want);
  }

  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    this.acceptClick(want);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index');
  }

  private acceptClick(want: Want): void {
    recordOpenedAlert(this.context, want).catch(() => {
      AppStorage.setOrCreate<string>('silverReceiptStatus', '手机本地记录保存失败。');
    });
  }
}
