// PA sales tax on lawn care (6%). The database stamps the rate on every
// booking (bookings.sales_tax_rate) and the edge functions charge it, so this
// file is only for showing the numbers. It must round the same way the server
// does: tax = round(price in cents × rate).
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export function salesTaxOf(amount: number, rate: number | null | undefined): number {
  const r = Number(rate || 0)
  if (!(r > 0) || !(amount > 0)) return 0
  return Math.round(Math.round(amount * 100) * r) / 100
}

export function withSalesTax(amount: number, rate: number | null | undefined): number {
  return Math.round((amount + salesTaxOf(amount, rate)) * 100) / 100
}

/** "6%" from 0.06 */
export function taxPercentLabel(rate: number | null | undefined): string {
  const p = Math.round(Number(rate || 0) * 10000) / 100
  return `${p}%`
}

let cached: number | null = null

/**
 * The rate a new booking in this state will get (before it exists). Reads the
 * public tax_settings table; 0 if MowList isn't collecting there.
 */
export function useSalesTaxRate(state: string = 'PA'): number {
  const [rate, setRate] = useState<number>(cached ?? 0)
  useEffect(() => {
    if (cached !== null) return
    let off = false
    supabase
      .from('tax_settings' as any)
      .select('rate, collecting')
      .eq('state', state.toUpperCase() === 'PENNSYLVANIA' ? 'PA' : state.toUpperCase())
      .maybeSingle()
      .then(({ data }: any) => {
        const r = data?.collecting ? Number(data.rate) || 0 : 0
        cached = r
        if (!off) setRate(r)
      })
    return () => { off = true }
  }, [state])
  return rate
}
