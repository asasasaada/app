import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { RideLog } from '../types';
import { buildGpx, rideFileBaseName, rideTitle } from '../utils/gpx';

/** GPX の MIME タイプ。 */
const GPX_MIME_TYPE = 'application/gpx+xml';

/** iOS での UTI。 */
const GPX_UTI = 'com.topografix.gpx';

/**
 * 走行記録を `.gpx` ファイルとして書き出す。
 *
 * 一時領域 (キャッシュ) に書き出してから共有する。
 * 古いファイルが残らないように、書き出す前に作り直す。
 */
async function writeRideGpx(ride: RideLog): Promise<File> {
  const file = new File(Paths.cache, `${rideFileBaseName(ride)}.gpx`);

  if (file.exists) file.delete();
  file.create({ intermediates: true, overwrite: true });
  await file.write(buildGpx(ride), { encoding: 'utf8' });

  return file;
}

/**
 * 走行記録を `.gpx` として外部アプリへ共有する。
 *
 * 共有できない端末では false を返す (呼び出し側で案内する)。
 */
export async function shareRideAsGpx(ride: RideLog): Promise<boolean> {
  try {
    if (!(await Sharing.isAvailableAsync())) {
      console.warn('[RideExport] この端末では共有できません');
      return false;
    }

    const file = await writeRideGpx(ride);

    await Sharing.shareAsync(file.uri, {
      mimeType: GPX_MIME_TYPE,
      dialogTitle: rideTitle(ride),
      UTI: GPX_UTI,
    });

    return true;
  } catch (error) {
    console.warn('[RideExport] GPX の共有に失敗しました', error);
    return false;
  }
}
