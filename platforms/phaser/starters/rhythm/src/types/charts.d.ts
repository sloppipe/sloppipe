declare module '*.txt?chart' {
  const chart: import('../logic/chart.ts').ChartData;
  export default chart;
}
