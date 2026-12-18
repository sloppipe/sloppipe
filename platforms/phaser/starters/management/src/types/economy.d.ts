declare module '*.json?economy' {
  const economy: import('../logic/economy.ts').Economy;
  export default economy;
}
