declare module '*.png' {
  const source: string
  export default source
}

interface Window {
  w3iHedgeFundHost?: {
    openMetaMask(): Promise<{ opened: boolean }>
  }
}
