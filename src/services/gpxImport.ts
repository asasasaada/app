import { Platform } from 'react-native';
import { parseGpx, type GpxCourse } from '../utils/gpxParser';

/**
 * .gpx ファイルを選んで解析してコースに変換するサービス。
 *
 * - Web: 隠し `<input type="file">` で読み込む (ネイティブモジュール不要)。
 * - Android (ネイティブ): `expo-document-picker` で選択し
 *   `expo-file-system` でテキストとして読む。
 *
 * どちらのプラットフォームでも戻り値は同じ `GpxCourse`。
 */

/** ファイル選択をキャンセルしたときのエラー (トーストを出さない)。 */
export class GpxPickCanceledError extends Error {
  constructor() {
    super('GPX file pick canceled');
    this.name = 'GpxPickCanceledError';
  }
}

/** Web の隠し file input でテキストファイルを読む。 */
function pickOnWeb(accept: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('ファイル選択に対応していません'));
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let settled = false;

    const cleanup = (): void => {
      input.remove();
    };

    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        settled = true;
        cleanup();
        reject(new GpxPickCanceledError());
        return;
      }
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        settled = true;
        cleanup();
        resolve(String(reader.result ?? ''));
      });
      reader.addEventListener('error', () => {
        settled = true;
        cleanup();
        reject(new Error('ファイルを読み込めませんでした'));
      });
      void reader.readAsText(file);
    });

    // キャンセル (ダイアログを閉じた) の検出。change が来なければキャンセル扱い。
    input.addEventListener('cancel', () => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new GpxPickCanceledError());
      }
    });

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * .gpx ファイルを選択して解析する。
 *
 * @returns 解析済みコース。キャンセル時は GpxPickCanceledError。
 * @throws 解析失敗 (呼び出し側でトースト表示)。
 */
export async function pickAndParseGpx(): Promise<GpxCourse> {
  let xml: string;

  if (Platform.OS === 'web') {
    xml = await pickOnWeb('.gpx,application/gpx+xml,text/xml');
  } else {
    // ネイティブ: expo-document-picker → expo-file-system でテキスト取得。
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/gpx+xml', 'text/xml', 'text/plain', '*/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) throw new GpxPickCanceledError();
    const asset = result.assets?.[0];
    if (!asset) throw new GpxPickCanceledError();
    const FileSystem = await import('expo-file-system/legacy');
    const uri = asset.uri;
    if (typeof uri !== 'string' || uri.length === 0) {
      throw new Error('ファイルの場所を取得できませんでした');
    }
    xml = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
  }

  return parseGpx(xml);
}
