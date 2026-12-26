/**
 * 画面輝度の判定ロジックの検証。
 *
 * 純関数 (`src/utils/brightness.ts`) だけを Node から読み込むので、
 * 実機やシミュレータなしで挙動を確認できる。
 */
import {
  LOW_BATTERY_THRESHOLD,
  NAV_BRIGHTNESS_DARK,
  NAV_BRIGHTNESS_LIGHT,
  POWER_SAVE_BRIGHTNESS_LIMIT,
  isLowBattery,
  navBrightnessForTheme,
  powerSaveBrightness,
} from '../src/utils/brightness';

/** 検証結果の集計。 */
let failures = 0;

/** 1 項目を検証する。 */
function check(label: string, condition: boolean): void {
  if (condition) {
    console.log(`  OK   ${label}`);
  } else {
    failures += 1;
    console.error(`  NG   ${label}`);
  }
}

console.log('navBrightnessForTheme');
check('ライトは 0.95', navBrightnessForTheme('light') === NAV_BRIGHTNESS_LIGHT);
check('ダークは 0.65', navBrightnessForTheme('dark') === NAV_BRIGHTNESS_DARK);
check('ライトは 1 以下', navBrightnessForTheme('light') <= 1);
check('ダークは 0 以上', navBrightnessForTheme('dark') >= 0);

console.log('isLowBattery');
check('20% 以下で省電力', isLowBattery(0.2));
check('19% も省電力', isLowBattery(0.19));
check('21% は通常', !isLowBattery(0.21));
check('100% は通常', !isLowBattery(1));
check('-1 (取得不可) は対象外', !isLowBattery(-1));
check('NaN は対象外', !isLowBattery(Number.NaN));
check('しきい値は 0.2', LOW_BATTERY_THRESHOLD === 0.2);

console.log('powerSaveBrightness');
check('明るい値は上限で打ち切る', powerSaveBrightness(0.95) === POWER_SAVE_BRIGHTNESS_LIMIT);
check('暗い値はそのまま', powerSaveBrightness(0.3) === 0.3);
check('上限は 0.45 以下', POWER_SAVE_BRIGHTNESS_LIMIT <= 0.45);
check('上限は 0 以上', POWER_SAVE_BRIGHTNESS_LIMIT >= 0);

if (failures > 0) {
  console.error(`\n${failures} 件が失敗しました`);
  process.exit(1);
}

console.log('\nALL PASS');
