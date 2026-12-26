import { create } from 'zustand';
import {
  abortVoiceSearch,
  startVoiceSearch,
  stopVoiceSearch,
  subscribeVoiceSearch,
  type VoiceSearchStatus,
} from '../services/voiceSearch';
import { useAppStore } from './useAppStore';
import { useToastStore } from './useToastStore';

interface VoiceStore {
  /** 音声認識の状態。 */
  status: VoiceSearchStatus;
  /** 認識中のテキスト。 */
  transcript: string;
  /** 音声検索のモーダルを出しているかどうか。 */
  active: boolean;

  /** 音声検索を始める。 */
  start: () => void;
  /** 音声認識を止める (最後の結果だけ受け取る)。 */
  stop: () => void;
  /** 音声検索を取り消す。 */
  cancel: () => void;
}

/**
 * 音声検索の状態。
 *
 * 音声認識の結果は `useVoiceStore` へ集めて、
 * 画面からは状態だけを見るようにする。
 */
export const useVoiceStore = create<VoiceStore>((set) => ({
  status: 'idle',
  transcript: '',
  active: false,

  start: () => {
    set({ status: 'starting', transcript: '', active: true });
    void startVoiceSearch();
  },

  stop: () => {
    stopVoiceSearch();
  },

  cancel: () => {
    abortVoiceSearch();
  },
}));

// 音声認識の結果をストアへ反映する。
subscribeVoiceSearch((event) => {
  switch (event.type) {
    case 'status':
      useVoiceStore.setState({
        status: event.status,
        active: event.status !== 'idle',
      });
      break;

    case 'transcript':
      useVoiceStore.setState({ transcript: event.text });
      break;

    case 'complete': {
      useVoiceStore.setState({
        status: 'idle',
        transcript: event.text,
        active: false,
      });

      const text = event.text.trim();
      if (!text) return;

      // 認識したキーワードで検索を実行する。
      // (検索画面に遷移してからクエリをセットすると、入力欄が空のまま
      //  検索が走ってしまうため、クエリを先にセットする)
      const app = useAppStore.getState();
      app.setQuery(text);
      app.openSearch();
      break;
    }

    case 'error':
      useVoiceStore.setState({ status: 'idle', active: false });
      useToastStore.getState().show(event.message);
      break;
  }
});
