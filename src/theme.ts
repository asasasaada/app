import { Platform, type ViewStyle } from 'react-native';

/** テーマ名。OS の配色設定に連動する。 */
export type ThemeName = 'light' | 'dark';

/**
 * 画面を構成する各部の色。
 *
 * ライト / ダークの 2 種類だけを持ち、`useAppTheme()` で切り替える。
 * すべてのコンポーネントはこの型だけを参照し、色の値を直接持ち込まない。
 */
export interface AppPalette {
  /** 画面全体のベース色。 */
  base: string;
  /** カード (上部バナーなど) の表面色。 */
  surface: string;
  /** 下部シートの背景色。 */
  sheet: string;
  /** やや明るい面 (進捗バーの溝・ボタンの背景)。 */
  surfaceAlt: string;
  /** アクセント色 (選択タブ・主ボタン・ルート線)。 */
  accent: string;
  /** アクセントを濃くした色 (淡い背景の上の文字)。 */
  accentDark: string;
  /** アクセントを薄くした背景。 */
  accentSoft: string;
  /** アクセント色の上に乗せる文字色。 */
  onAccent: string;
  /** 通常文字。 */
  text: string;
  /** やや重要度の低い文字。 */
  textSecondary: string;
  /** 補足・非活性の文字。 */
  textMuted: string;
  /** 区切り線・枠線。 */
  border: string;
  /** 控えめな区切り線。 */
  divider: string;
  /** 小さなチップなどの背景。 */
  chip: string;
  /** チップの選択時の背景。 */
  chipActive: string;
  /** 警告色 (エラー表示など)。 */
  danger: string;
  /** 成功・連結など前向きな操作の淡い背景。 */
  successSoft: string;
  /** 警告色の淡い背景。 */
  dangerSoft: string;
  /** 「終了」ボタンなど、警告の意味で塗るボタン。 */
  dangerStrong: string;
  /** 肯定的な操作の色。 */
  success: string;
  /** 背後の色を暗くするオーバーレイ。 */
  overlay: string;
  /** 地図が読めていないときの下地色。 */
  mapBackdrop: string;
  /** 押下時の暗転。 */
  pressed: string;
  /** 半透明の面 (地図の上に置くボタンなど)。 */
  glass: string;
}

/**
 * ライトテーマの配色。
 *
 * Apple Maps / Strava 風の洗練トーン:
 * 文字はディープスレート `#0F172A`、サブテキストはクールグレー `#64748B`、
 * アクセントは Apple Blue `#007AFF` と安心エメラルド `#10B981` の 2 色に絞る。
 * 浮遊要素の面は少し透けた高輝度ホワイト (`glass`) で、
 * 枠線は極細のハイライトのみにする。
 */
export const light: AppPalette = {
  // サブ画面 (履歴・設定・コースプランナーなど) 共通の背景。
  // iOS のシステムグレー 6 (#F2F2F7) に合わせる (v2.1.3)。
  base: '#F2F2F7',
  surface: '#FFFFFF',
  // シートも少し透けさせ、Web では backdrop blur と合わせてすりガラスにする。
  sheet: 'rgba(255, 255, 255, 0.92)',
  surfaceAlt: '#F1F5F9',
  accent: '#007AFF',
  accentDark: '#0062CC',
  accentSoft: 'rgba(0, 122, 255, 0.12)',
  onAccent: '#FFFFFF',
  text: '#0F172A',
  textSecondary: '#64748B',
  textMuted: '#94A3B8',
  // 濃いグレーの枠線は廃止し、極細のハイライト境界線にする。
  border: 'rgba(15, 23, 42, 0.06)',
  divider: 'rgba(15, 23, 42, 0.05)',
  chip: '#F1F5F9',
  chipActive: '#007AFF',
  danger: '#DC2626',
  dangerSoft: 'rgba(220, 38, 38, 0.10)',
  dangerStrong: '#EF4444',
  success: '#10B981',
  successSoft: 'rgba(16, 185, 129, 0.12)',
  overlay: 'rgba(15, 23, 42, 0.40)',
  mapBackdrop: '#E9EDF2',
  pressed: 'rgba(15, 23, 42, 0.08)',
  glass: 'rgba(255, 255, 255, 0.90)',
};

/**
 * ダークテーマの配色。
 *
 * 背景は濃紺 `#111827`、カードやシートは `#1E293B`、
 * アクセントはスカイブルー `#60A5FA`。
 */
export const dark: AppPalette = {
  base: '#111827',
  surface: '#1E293B',
  sheet: 'rgba(17, 24, 39, 0.92)',
  surfaceAlt: '#334155',
  accent: '#60A5FA',
  accentDark: '#93C5FD',
  accentSoft: 'rgba(96, 165, 250, 0.16)',
  onAccent: '#0F172A',
  text: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  // 暗い面の上では白いハイライト境界線 (グラスの縁の光)。
  border: 'rgba(255, 255, 255, 0.10)',
  divider: 'rgba(255, 255, 255, 0.08)',
  chip: '#334155',
  chipActive: '#60A5FA',
  danger: '#F87171',
  dangerSoft: 'rgba(248, 113, 113, 0.16)',
  dangerStrong: '#EF4444',
  success: '#34D399',
  successSoft: 'rgba(52, 211, 153, 0.18)',
  overlay: 'rgba(2, 6, 23, 0.60)',
  mapBackdrop: '#0B1220',
  pressed: 'rgba(15, 23, 42, 0.55)',
  glass: 'rgba(30, 41, 59, 0.90)',
};

/**
 * 試験的機能「Liquid Glass デザイン」用のライト配色。
 *
 * 面を大きく透かし、地図や背景グラデーションの色が操作面へ
 * 滲むようにする。縁は白いハイライトで定義し、文字の可読性は
 * 濃いスレートで確保する。
 */
export const liquidLight: AppPalette = {
  ...light,
  base: '#DDEBFF',
  surface: 'rgba(255, 255, 255, 0.58)',
  sheet: 'rgba(255, 255, 255, 0.52)',
  surfaceAlt: 'rgba(255, 255, 255, 0.42)',
  accentSoft: 'rgba(0, 122, 255, 0.18)',
  text: '#0B1B2B',
  textSecondary: 'rgba(11, 27, 43, 0.72)',
  textMuted: 'rgba(11, 27, 43, 0.56)',
  border: 'rgba(255, 255, 255, 0.72)',
  divider: 'rgba(11, 27, 43, 0.10)',
  chip: 'rgba(255, 255, 255, 0.48)',
  pressed: 'rgba(255, 255, 255, 0.30)',
  glass: 'rgba(255, 255, 255, 0.46)',
};

/** 試験的機能「Liquid Glass デザイン」用のダーク配色。 */
export const liquidDark: AppPalette = {
  ...dark,
  base: '#07111F',
  surface: 'rgba(30, 41, 59, 0.58)',
  sheet: 'rgba(15, 23, 42, 0.55)',
  surfaceAlt: 'rgba(51, 65, 85, 0.52)',
  accentSoft: 'rgba(96, 165, 250, 0.22)',
  textSecondary: 'rgba(248, 250, 252, 0.78)',
  textMuted: 'rgba(248, 250, 252, 0.60)',
  border: 'rgba(255, 255, 255, 0.30)',
  divider: 'rgba(255, 255, 255, 0.14)',
  chip: 'rgba(51, 65, 85, 0.55)',
  pressed: 'rgba(255, 255, 255, 0.14)',
  glass: 'rgba(30, 41, 59, 0.48)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

/**
 * 画面いっぱいに広げるためのスタイル。
 *
 * `StyleSheet.absoluteFillObject` は React Native 0.88 の型定義から消されているため、
 * 展開して使える素のオブジェクトとして保持している。
 */
export const absoluteFill = {
  position: 'absolute',
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  /** 影付きの大型カード (ルート選択画面の下部カードなど)。 */
  card: 24,
  /** ボトムシート上部の大角丸。 */
  sheet: 28,
  xl: 28,
  pill: 999,
} as const;

/**
 * Android の elevation と iOS 風 shadow を同時に指定する。
 *
 * Apple Maps 風の「広く柔らかい」影:
 * 色は `#0F172A`、縦にやや長く落とし、不透明度は控えめにする。
 */
export const shadow = (level: 1 | 2 | 3 = 2) => {
  const config = {
    1: { radius: 8, opacity: 0.06, elevation: 3, y: 4 },
    2: { radius: 20, opacity: 0.08, elevation: 6, y: 8 },
    3: { radius: 28, opacity: 0.12, elevation: 10, y: 12 },
  }[level];

  return {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: config.y },
    shadowOpacity: config.opacity,
    shadowRadius: config.radius,
    elevation: config.elevation,
  };
};

/**
 * 地図の上に浮くカード用の影。
 *
 * ルート選択画面の下部カードと、ナビ中の上部バナーで使う。
 */
export const shadowFloating: ViewStyle = {
  shadowColor: '#0F172A',
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.08,
  shadowRadius: 20,
  elevation: 6,
};

/**
 * すりガラス質感 (backdrop blur)。
 *
 * Web では `backdropFilter` で背景をぼかす。ネイティブ (Android) には
 * 標準で blur の API がないため空オブジェクトになり、
 * 透過した `palette.glass` の面だけが使われる。
 */
export const glassBlur: ViewStyle = Platform.select({
  web: { backdropFilter: 'blur(16px)' },
  default: {},
}) as ViewStyle;
