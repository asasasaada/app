import { registerWebModule, NativeModule } from 'expo';

// MediaControllerModule は web には存在しない。
class MediaControllerModule extends NativeModule {}

export default registerWebModule(MediaControllerModule, 'MediaController');
