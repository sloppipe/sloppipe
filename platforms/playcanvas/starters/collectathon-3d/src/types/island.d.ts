declare module '*.json?island' {
  import type { Island } from '../logic/island.ts';
  const island: Island;
  export default island;
}
