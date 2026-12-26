/**
 * 現在時刻と緯度経度から「太陽の位置」を計算する軽量ユーティリティ。
 *
 * NOAA の太陽位置計算 (NOAA Solar Calculator の近似式) を簡略化したもの。
 * ライブラリ無し・追加依存ゼロで、1 回の計算は数マイクロ秒程度。
 *
 * 使い道:
 * - `azimuth` → ヒルシェード (陰影起伏) の `hillshade-illumination-direction`。
 *   朝は東から、正午は南から、夕方は西から光が当たるようになる。
 * - `altitude` (高度角) → 夜間判定。日の入り後〜日の出前は
 *   `isNight = true` になり、呼び出し側は月明かり風のクールトーンへ切替える。
 */

/** 計算結果の太陽位置。 */
export interface SunPosition {
  /** 太陽方位角 (北 = 0°、東 = 90°、南 = 180°、西 = 270°、0〜360)。 */
  azimuth: number;
  /** 太陽高度角 (地平線 = 0°、真上 = 90°、地平線下は負)。 */
  altitude: number;
  /** 夜間かどうか (太陽高度が 0° 未満 = 日没後〜日の出前)。 */
  isNight: boolean;
}

const RAD = Math.PI / 180;

/**
 * 指定時刻・地点の太陽位置を計算する。
 *
 * @param latitude 緯度 (度)
 * @param longitude 経度 (度)
 * @param date 計算する時刻 (省略時は現在時刻)
 */
export function computeSunPosition(
  latitude: number,
  longitude: number,
  date: Date = new Date(),
): SunPosition {
  // ユリウス日 → 2000 年 (J2000) からのユリウス世紀数。
  const julianDay = date.getTime() / 86400000 + 2440587.5;
  const jc = (julianDay - 2451545.0) / 36525.0;

  // --- 太陽の見かけの黄経 (NOAA 近似式) ---
  const geomMeanLongSun = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const geomMeanAnomSun = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eccentricity = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const sunEqOfCtr =
    Math.sin(RAD * geomMeanAnomSun) *
      (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(RAD * 2 * geomMeanAnomSun) * (0.019993 - 0.000101 * jc) +
    Math.sin(RAD * 3 * geomMeanAnomSun) * 0.000289;
  const trueLong = geomMeanLongSun + sunEqOfCtr;
  const apparentLong =
    trueLong - 0.00569 - 0.00478 * Math.sin(RAD * (125.04 - 1934.136 * jc));

  // --- 赤緯 (太陽が真上に来る緯度) ---
  const meanObliq =
    23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(RAD * (125.04 - 1934.136 * jc));
  const declination =
    Math.asin(Math.sin(RAD * obliqCorr) * Math.sin(RAD * apparentLong)) / RAD;

  // --- 均時差 (分) — 真太陽時と平均太陽時のずれ ---
  const variY = Math.tan(RAD * (obliqCorr / 2)) ** 2;
  const eqOfTime =
    4 *
    (variY * Math.sin(2 * RAD * geomMeanLongSun) -
      2 * eccentricity * Math.sin(RAD * geomMeanAnomSun) +
      4 * eccentricity * variY * Math.sin(RAD * geomMeanAnomSun) * Math.cos(2 * RAD * geomMeanLongSun) -
      0.5 * variY * variY * Math.sin(4 * RAD * geomMeanLongSun) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * RAD * geomMeanAnomSun));

  // --- 真太陽時の時角 (正午 = 0°、午前 = 負、午後 = 正) ---
  const utcMinutes =
    date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const trueSolarTime = (utcMinutes + eqOfTime + 4 * longitude + 1440) % 1440;
  const hourAngle = trueSolarTime / 4 - 180;

  // --- 高度角・方位角 ---
  const cosZenith =
    Math.sin(RAD * latitude) * Math.sin(RAD * declination) +
    Math.cos(RAD * latitude) * Math.cos(RAD * declination) * Math.cos(RAD * hourAngle);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith))) / RAD;
  const altitude = 90 - zenith;

  let azimuth = 0;
  const denom = Math.cos(RAD * latitude) * Math.sin(RAD * zenith);
  if (Math.abs(denom) > 1e-9) {
    // acos で得られるのは「南基準・西向き正」の角度。
    // 北基準・時計回り (北 0° / 東 90° / 南 180° / 西 270°) へ変換する:
    // 午前 (時角 < 0) は南の東側、午後 (時角 > 0) は南の西側。
    const cosAz =
      (Math.sin(RAD * latitude) * Math.cos(RAD * zenith) - Math.sin(RAD * declination)) /
      denom;
    const azimuthFromSouth =
      Math.acos(Math.min(1, Math.max(-1, cosAz))) / RAD;
    azimuth = hourAngle > 0 ? 180 + azimuthFromSouth : 180 - azimuthFromSouth;
  }

  return {
    azimuth: (azimuth + 360) % 360,
    altitude,
    isNight: altitude < 0,
  };
}
