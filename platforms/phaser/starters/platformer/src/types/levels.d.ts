declare module '*.txt?level' {
  const level: import('../logic/level.ts').LevelData;
  export default level;
}
