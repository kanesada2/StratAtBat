// tsx のローダーを登録してから TypeScript のワーカー本体を読み込む
import { register } from 'tsx/esm/api';
register();
await import('./worker.ts');
