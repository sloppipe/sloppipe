// Every generated prop: name -> source. `npm run assets` writes public/generated/<name>.glb.
import type { Prop } from '../tools/gltf.ts';
import { rover } from './rover.ts';
import { sprocket } from './sprocket.ts';

export const ASSETS: Record<string, () => Prop> = { rover, sprocket };
