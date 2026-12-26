import { registerWebModule, NativeModule } from 'expo';

// PipModeModule は web には存在しない。
class PipModeModule extends NativeModule {}

export default registerWebModule(PipModeModule, 'PipMode');
