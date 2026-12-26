const { createRunOncePlugin, withAndroidManifest } = require('expo/config-plugins');

/**
 * PiP (ピクチャーインピクチャー) で必要な configChanges。
 *
 * 画面サイズが変わっても Activity が作り直されないようにするため指定する。
 * Expo が既定で設定している値へ「足す」 (上書きはしない)。
 */
const PIP_CONFIG_CHANGES = ['screenSize', 'smallestScreenSize', 'screenLayout', 'orientation'];

/**
 * MainActivity に PiP 用の属性を足す。
 *
 * - `android:supportsPictureInPicture` : 小窓表示を許可する。
 * - `android:configChanges`            : 小窓へ移行すると画面サイズが変わるので、
 *   Activity が再生成されないように画面系の変更を受け取る。
 */
const withPipMode = (config) =>
  withAndroidManifest(config, (config) => {
    const application = config.modResults.manifest.application?.[0];
    if (!application) return config;

    const activities = application.activity ?? [];
    const mainActivity = activities.find(
      (activity) => activity.$?.['android:name'] === '.MainActivity',
    );
    if (!mainActivity) return config;

    if (!mainActivity.$) mainActivity.$ = {};

    // 小窓表示できるようにする。
    mainActivity.$['android:supportsPictureInPicture'] = 'true';

    // 既存の configChanges に PiP で必要な項目を足す。
    const current = mainActivity.$['android:configChanges'];
    const values =
      typeof current === 'string' && current.length > 0 ? current.split('|') : [];
    for (const value of PIP_CONFIG_CHANGES) {
      if (!values.includes(value)) values.push(value);
    }
    mainActivity.$['android:configChanges'] = values.join('|');

    return config;
  });

module.exports = createRunOncePlugin(withPipMode, 'pip-mode', '1.0.0');
